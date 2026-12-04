import { copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const OPENCV_NAMED_FUNCTION =
  'function createNamedFunction(name,body){name=makeLegalFunctionName(name);return new Function("body","return function "+name+"() {\\n"+\'    "use strict";\'+"    return body.apply(this, arguments);\\n"+"};\\n")(body)}';

const CSP_SAFE_NAMED_FUNCTION =
  "function createNamedFunction(name,body){makeLegalFunctionName(name);return function(){return body.apply(this,arguments)}}";

const OPENCV_DYN_CALLER =
  'function makeDynCaller(dynCall){var args=[];for(var i=1;i<signature.length;++i){args.push("a"+i)}var name="dynCall_"+signature+"_"+rawFunction;var body="return function "+name+"("+args.join(", ")+") {\\n";body+="    return dynCall(rawFunction"+(args.length?", ":"")+args.join(", ")+");\\n";body+="};\\n";return new Function("dynCall","rawFunction",body)(dynCall,rawFunction)}';

const CSP_SAFE_DYN_CALLER =
  "function makeDynCaller(dynCall){return function(...args){return dynCall(rawFunction,...args)}}";

const OPENCV_INVOKER_PATTERN =
  /function craftInvokerFunction\(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc\)\{.*?\}(?=function heap32VectorToArray)/s;

const CSP_SAFE_INVOKER =
  "function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){var argCount=argTypes.length;if(argCount<2){throwBindingError(\"argTypes array size mismatch! Must at least get return value and 'this' types!\")}var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}var returns=argTypes[0].name!==\"void\";var expectedArgCount=argCount-2;var argsWired=new Array(expectedArgCount);var invokerFuncArgs=[];var destructors=[];return function(...args){if(args.length!==expectedArgCount){throwBindingError(\"function \"+humanName+\" called with \"+args.length+\" arguments, expected \"+expectedArgCount+\" args!\")}destructors.length=0;invokerFuncArgs.length=isClassMethodFunc?2:1;invokerFuncArgs[0]=cppTargetFunc;var thisWired;if(isClassMethodFunc){thisWired=argTypes[1].toWireType(destructors,this);invokerFuncArgs[1]=thisWired}for(var i=0;i<expectedArgCount;++i){argsWired[i]=argTypes[i+2].toWireType(destructors,args[i]);invokerFuncArgs.push(argsWired[i])}var rv=cppInvokerFunc(...invokerFuncArgs);if(needsDestructorStack){runDestructors(destructors)}else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){var param=i===1?thisWired:argsWired[i-2];if(argTypes[i].destructorFunction!==null){argTypes[i].destructorFunction(param)}}}return returns?argTypes[0].fromWireType(rv):undefined}}";

const OPENCV_METHOD_CALLER_PATTERN =
  /function __emval_get_method_caller\(argCount,argTypes\)\{.*?\}(?=function __emval_get_property)/s;

const CSP_SAFE_METHOD_CALLER =
  "function __emval_get_method_caller(argCount,argTypes){var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];var argumentTypes=types.slice(1);var invokerFunction=function(handle,name,destructors,args){var values=new Array(argumentTypes.length);var offset=0;for(var i=0;i<argumentTypes.length;++i){values[i]=argumentTypes[i].readValueFromPointer(args+offset);offset+=argumentTypes[i].argPackAdvance}var rv=handle[name](...values);for(var i=0;i<argumentTypes.length;++i){if(argumentTypes[i].deleteObject){argumentTypes[i].deleteObject(values[i])}}return retType.isVoid?undefined:retType.toWireType(destructors,rv)};return __emval_addMethodCaller(invokerFunction)}";

const ORT_127_METHOD_CALLER =
  /function Pb\(a,b,d\)\{var \[c,\.\.\.e\]=Df\(a,b>>>0\);.*?return Cf\(Object\.defineProperty\(d,"name",\{value:l\}\)\)\}/s;

const ORT_127_CSP_SAFE_METHOD_CALLER =
  'function Pb(a,b,d){var [c,...e]=Df(a,b>>>0);b=c.Vc.bind(c);var g=e.map(n=>n.Uc.bind(n));var k=function(handle,methodName,destructorsRef,args){var values=g.map((reader,index)=>reader(args+8*index));var result;if(d===0)result=V(handle)(...values);else if(d===2)result=Reflect.construct(V(handle),values);else if(d===1)result=V(handle)[Gf(methodName)](...values);else result=values.length?values[values.length-1]:undefined;return c.zd?result:Ef(b,destructorsRef,result)};var l=`methodCaller<(${e.map(n=>n.name)}) => ${c.name}>`;return Cf(Object.defineProperty(k,"name",{value:l}))}';

const ORT_TRANSFORMERS_METHOD_CALLER =
  /function Pb\(a,b,c\)\{var \[d,\.\.\.e\]=Kg\(a,b>>>0\);.*?return Jg\(Object\.defineProperty\(c,"name",\{value:k\}\)\)\}/s;

const ORT_TRANSFORMERS_CSP_SAFE_METHOD_CALLER =
  'function Pb(a,b,c){var [d,...e]=Kg(a,b>>>0);b=d.Sc.bind(d);var f=e.map(m=>m.Rc.bind(m));var h=function(handle,methodName,destructorsRef,args){var values=f.map((reader,index)=>reader(args+8*index));var result;if(c===0)result=R(handle)(...values);else if(c===2)result=Reflect.construct(R(handle),values);else if(c===1)result=R(handle)[Ng(methodName)](...values);else result=values.length?values[values.length-1]:undefined;return d.fe?result:Lg(b,destructorsRef,result)};var k=`methodCaller<(${e.map(m=>m.name)}) => ${d.name}>`;return Jg(Object.defineProperty(h,"name",{value:k}))}';

function patchOrtRuntimeCsp(source: string, pattern: RegExp, replacement: string, label: string): string {
  const matches = source.match(new RegExp(pattern.source, "gs"));
  if (matches?.length !== 1) {
    throw new Error(`${label} CSP patch target changed. Review ONNX Runtime before building.`);
  }
  const patched = source.replace(pattern, replacement);
  if (/\bnew\s+Function\s*\(/u.test(patched)) {
    throw new Error(`${label} still contains a string-based Function constructor.`);
  }
  return patched;
}

const PADDLE_RUN_INFERENCE = `async function runInference(session, inputTensor) {
  const inputName = session.inputNames[0];
  const outputMap = await session.run({ [inputName]: inputTensor });
  return outputMap[session.outputNames[0]];
}`;

const PADDLE_SAFE_RUN_INFERENCE = `async function runInference(session, inputTensor) {
  const inputName = session.inputNames[0];
  try {
    const outputMap = await session.run({ [inputName]: inputTensor });
    return outputMap[session.outputNames[0]];
  } finally {
    inputTensor.dispose();
  }
}`;

const PADDLE_DET_OUTPUT = `const fullOutput = await runInference(sessionState.session, inputTensor);
        const internals = postprocess$1(runCtx, fullOutput, preps, params);`;

const PADDLE_SAFE_DET_OUTPUT = `const fullOutput = await runInference(sessionState.session, inputTensor);
        const internals = (() => {
          try {
            return postprocess$1(runCtx, fullOutput, preps, params);
          } finally {
            fullOutput.dispose();
          }
        })();`;

const PADDLE_REC_OUTPUT = `const output = await runInference(sessionState.session, inputTensor);
        const batchResults = postprocess(output, charDict);`;

const PADDLE_SAFE_REC_OUTPUT = `const output = await runInference(sessionState.session, inputTensor);
        const batchResults = (() => {
          try {
            return postprocess(output, charDict);
          } finally {
            output.dispose();
          }
        })();`;

function patchPaddleOcrTensorDisposal(): Plugin {
  let patched = false;

  return {
    name: "patch-paddleocr-tensor-disposal",
    enforce: "pre",
    transform(source, id) {
      if (!id.replaceAll("\\\\", "/").includes("@paddleocr/paddleocr-js/dist/index.mjs")) {
        return null;
      }
      const targets = [PADDLE_RUN_INFERENCE, PADDLE_DET_OUTPUT, PADDLE_REC_OUTPUT];
      if (targets.some((target) => source.split(target).length !== 2)) {
        throw new Error("PaddleOCR tensor-disposal patch target changed. Review the dependency before building.");
      }
      patched = true;
      return source
        .replace(PADDLE_RUN_INFERENCE, PADDLE_SAFE_RUN_INFERENCE)
        .replace(PADDLE_DET_OUTPUT, PADDLE_SAFE_DET_OUTPUT)
        .replace(PADDLE_REC_OUTPUT, PADDLE_SAFE_REC_OUTPUT);
    },
    buildEnd() {
      if (!patched) throw new Error("PaddleOCR tensor-disposal patch was not applied.");
    }
  };
}

function patchOpenCvForExtensionCsp(): Plugin {
  let patched = false;

  return {
    name: "patch-opencv-for-extension-csp",
    enforce: "pre",
    transform(source, id) {
      if (!id.replaceAll("\\\\", "/").includes("@techstark/opencv-js/dist/opencv.js")) {
        return null;
      }

      const invokerMatches = source.match(new RegExp(OPENCV_INVOKER_PATTERN.source, "gs"));
      const methodCallerMatches = source.match(
        new RegExp(OPENCV_METHOD_CALLER_PATTERN.source, "gs")
      );
      if (
        !source.includes(OPENCV_NAMED_FUNCTION) ||
        !source.includes(OPENCV_DYN_CALLER) ||
        invokerMatches?.length !== 1 ||
        methodCallerMatches?.length !== 1
      ) {
        throw new Error("OpenCV CSP patch target changed. Review the dependency before building.");
      }

      patched = true;
      return source
        .replace(OPENCV_NAMED_FUNCTION, CSP_SAFE_NAMED_FUNCTION)
        .replace(OPENCV_DYN_CALLER, CSP_SAFE_DYN_CALLER)
        .replace(OPENCV_INVOKER_PATTERN, CSP_SAFE_INVOKER)
        .replace(OPENCV_METHOD_CALLER_PATTERN, CSP_SAFE_METHOD_CALLER);
    },
    buildEnd() {
      if (!patched) {
        throw new Error("OpenCV CSP patch was not applied.");
      }
    }
  };
}

function copyOrtWasm(): Plugin {
  return {
    name: "copy-ort-wasm",
    closeBundle() {
      const sourceDir = resolve("node_modules/onnxruntime-web/dist");
      const transformersPackageDir = realpathSync(resolve("node_modules/@huggingface/transformers"));
      const transformersOrtDir = resolve(transformersPackageDir, "..", "..", "onnxruntime-web", "dist");
      const targetDir = resolve("dist/ort");
      mkdirSync(targetDir, { recursive: true });

      const requiredOrtFiles = new Set([
        "ort-wasm-simd-threaded.jsep.mjs",
        "ort-wasm-simd-threaded.jsep.wasm"
      ]);

      for (const filename of readdirSync(sourceDir)) {
        if (requiredOrtFiles.has(filename)) {
          const sourcePath = resolve(sourceDir, filename);
          const targetPath = resolve(targetDir, filename);
          if (filename.endsWith(".mjs")) {
            const source = readFileSync(sourcePath, "utf8");
            writeFileSync(targetPath, patchOrtRuntimeCsp(
              source,
              ORT_127_METHOD_CALLER,
              ORT_127_CSP_SAFE_METHOD_CALLER,
              "OCR ONNX Runtime"
            ), "utf8");
          } else {
            copyFileSync(sourcePath, targetPath);
          }
        }
      }

      for (const filename of [
        "ort-wasm-simd-threaded.asyncify.mjs",
        "ort-wasm-simd-threaded.asyncify.wasm"
      ]) {
        const sourcePath = resolve(transformersOrtDir, filename);
        const targetPath = resolve(targetDir, filename);
        if (filename.endsWith(".mjs")) {
          const source = readFileSync(sourcePath, "utf8");
          writeFileSync(targetPath, patchOrtRuntimeCsp(
            source,
            ORT_TRANSFORMERS_METHOD_CALLER,
            ORT_TRANSFORMERS_CSP_SAFE_METHOD_CALLER,
            "Transformers.js ONNX Runtime"
          ), "utf8");
        } else {
          copyFileSync(sourcePath, targetPath);
        }
      }
    }
  };
}

function sanitizeExtensionBundle(): Plugin {
  return {
    name: "sanitize-extension-bundle",
    closeBundle() {
      const assetsDir = resolve("dist/assets");

      for (const filename of readdirSync(assetsDir)) {
        const filepath = resolve(assetsDir, filename);

        if (filename.startsWith("worker-entry-") && filename.endsWith(".js")) {
          rmSync(filepath);
          continue;
        }

        if (filename.startsWith("ort-wasm-simd-threaded.jsep-") && filename.endsWith(".wasm")) {
          rmSync(filepath);
          continue;
        }

        if (filename.startsWith("ort-wasm-simd-threaded.asyncify-") && filename.endsWith(".wasm")) {
          rmSync(filepath);
          continue;
        }

        if (filename.endsWith(".js")) {
          const source = readFileSync(filepath, "utf8");
          const sanitized = source.replaceAll(
            /https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@[^/]+\/dist\//g,
            "/ort/"
          );
          writeFileSync(filepath, sanitized, "utf8");
        }
      }
    }
  };
}

export default defineConfig({
  plugins: [
    patchPaddleOcrTensorDisposal(),
    patchOpenCvForExtensionCsp(),
    copyOrtWasm(),
    sanitizeExtensionBundle()
  ],
  server: {
    headers: {
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Opener-Policy": "same-origin"
    }
  },
  preview: {
    headers: {
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Opener-Policy": "same-origin"
    }
  },
  build: {
    target: "chrome138",
    sourcemap: false,
    rollupOptions: {
      input: {
        probe: resolve("probe.html"),
        popup: resolve("popup.html"),
        settings: resolve("settings.html"),
        offscreen: resolve("offscreen.html"),
        background: resolve("src/background.ts"),
        content: resolve("src/content.ts")
      },
      output: {
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]"
      }
    }
  }
});
