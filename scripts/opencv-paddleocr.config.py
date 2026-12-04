# Minimal OpenCV.js export list required by PaddleOCR.js 0.4.2.
# OpenCV's binding generator provides makeWhiteList when loading this file.

core = {
    '': ['mean', 'rotate'],
}

imgproc = {
    '': [
        'cvtColor',
        'fillPoly',
        'findContours',
        'getPerspectiveTransform',
        'minAreaRect',
        'resize',
        'warpPerspective',
    ],
}

white_list = makeWhiteList([core, imgproc])
