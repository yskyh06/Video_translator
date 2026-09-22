"""PySide6 desktop shell for Local Video Translator."""

from __future__ import annotations

import json
import os
import secrets
import sys
from collections.abc import Callable
from pathlib import Path

from PySide6.QtCore import (
    QByteArray,
    QEasingCurve,
    QObject,
    QProcess,
    QProcessEnvironment,
    QRunnable,
    QThreadPool,
    QTimer,
    QUrl,
    QVariantAnimation,
    QSize,
    Qt,
    Signal,
    Slot,
)
from PySide6.QtGui import (
    QColor,
    QCloseEvent,
    QDesktopServices,
    QFont,
    QIcon,
    QPainter,
    QPixmap,
)
from PySide6.QtNetwork import QNetworkReply, QNetworkRequest, QNetworkAccessManager
from PySide6.QtWidgets import (
    QApplication,
    QButtonGroup,
    QComboBox,
    QDialog,
    QFileDialog,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMainWindow,
    QMessageBox,
    QPlainTextEdit,
    QProgressBar,
    QPushButton,
    QScrollArea,
    QSizePolicy,
    QSpinBox,
    QStackedWidget,
    QStyleFactory,
    QVBoxLayout,
    QWidget,
)

from desktop_app import (
    APP_NAME,
    DEFAULT_MODEL,
    LARGE_MODEL,
    LANGUAGES,
    MODEL_LABELS,
    OCR_MODEL_NAMES,
    available_models,
    build_server_command,
    clear_directory_contents,
    delete_supported_ocr_model_data,
    delete_supported_model_data,
    huggingface_cache_root,
    load_settings,
    model_is_cached,
    ocr_model_is_cached,
    paddlex_model_cache_root,
    save_settings,
    settings_path,
    validate_delete_target,
)


MAX_LOG_BLOCKS = 2000
HEALTH_INTERVAL_MS = 1000
HEALTH_TIMEOUT_MS = 700
SIDEBAR_COLLAPSED_WIDTH = 76
SIDEBAR_EXPANDED_WIDTH = 204
SIDEBAR_ANIMATION_MS = 160

MODEL_DETAILS = {
    DEFAULT_MODEL: {
        "title": "Hy-MT2 1.8B",
        "tag": "권장",
        "description": "Tencent가 공개한 경량 다국어 번역 모델입니다. 실시간 자막 번역의 속도와 품질 균형을 위한 기본 모델로 사용합니다.",
        "hardware": "VRAM 6GB 이상 · RAM 16GB 이상 · 저장 공간 약 5GB",
        "download_size": "공식 저장소 약 4.09GB",
        "license": "Apache License 2.0",
        "copyright": "Copyright © 2026 Tencent. All rights reserved.",
        "model_url": "https://huggingface.co/tencent/Hy-MT2-1.8B",
        "license_url": "https://huggingface.co/tencent/Hy-MT2-1.8B/blob/main/LICENSE.txt",
    },
    LARGE_MODEL: {
        "title": "Hy-MT2 7B",
        "tag": "고품질",
        "description": "더 넓은 모델 용량으로 번역 품질을 우선하는 다국어 번역 모델입니다. 현재 비양자화 로더에서는 8GB GPU 사용을 권장하지 않습니다.",
        "hardware": "VRAM 20GB 이상 · RAM 32GB 이상 · 저장 공간 약 18GB",
        "download_size": "공식 저장소 약 16.1GB",
        "license": "Apache License 2.0",
        "copyright": "Copyright © 2026 Tencent. All rights reserved.",
        "model_url": "https://huggingface.co/tencent/Hy-MT2-7B",
        "license_url": "https://huggingface.co/tencent/Hy-MT2-7B/blob/main/LICENSE.txt",
    },
}

MODEL_PROJECT_URL = "https://github.com/Tencent-Hunyuan/Hy-MT2"
MODEL_REPORT_URL = "https://arxiv.org/abs/2605.22064"
PADDLEOCR_DOC_URL = "https://www.paddleocr.ai/main/en/version3.x/pipeline_usage/OCR.html"
PADDLEOCR_PROJECT_URL = "https://github.com/PaddlePaddle/PaddleOCR"
PADDLEOCR_LICENSE_URL = "https://github.com/PaddlePaddle/PaddleOCR/blob/main/LICENSE"

OCR_MODEL_DETAILS = {
    "PP-OCRv6_small_det": {
        "title": "PP-OCRv6 Small Detection",
        "tag": "필수 · 검출",
        "description": "프레임에서 텍스트 영역을 찾는 공통 검출 모델입니다. 모든 OCR 언어에서 함께 사용합니다.",
        "hardware": "OCR 전용 환경 · GPU/CPU 지원",
        "download_size": "공식 모델 약 9.6MB",
        "license": "Apache License 2.0",
        "copyright": "PaddleOCR contributors",
        "model_url": PADDLEOCR_DOC_URL,
        "classifications": ("권장 모델", "저사양 모델", "신뢰할 수 있는 모델"),
    },
    "PP-OCRv6_small_rec": {
        "title": "PP-OCRv6 Small Recognition",
        "tag": "일본어 · 다국어",
        "description": "일본어와 다국어 텍스트를 읽는 기본 인식 모델입니다. 현재 일본어 OCR에 사용합니다.",
        "hardware": "OCR 전용 환경 · GPU/CPU 지원",
        "download_size": "공식 모델 약 20.4MB",
        "license": "Apache License 2.0",
        "copyright": "PaddleOCR contributors",
        "model_url": PADDLEOCR_DOC_URL,
        "classifications": ("권장 모델", "저사양 모델", "신뢰할 수 있는 모델"),
    },
    "en_PP-OCRv5_mobile_rec": {
        "title": "PP-OCRv5 English Recognition",
        "tag": "영어",
        "description": "영어·숫자와 공백 표현에 최적화된 경량 텍스트 인식 모델입니다.",
        "hardware": "OCR 전용 환경 · GPU/CPU 지원",
        "download_size": "공식 모델 약 7.5MB",
        "license": "Apache License 2.0",
        "copyright": "PaddleOCR contributors",
        "model_url": PADDLEOCR_DOC_URL,
        "classifications": ("저사양 모델", "신뢰할 수 있는 모델"),
    },
    "korean_PP-OCRv5_mobile_rec": {
        "title": "PP-OCRv5 Korean Recognition",
        "tag": "한국어",
        "description": "한국어·영어·숫자를 지원하는 경량 텍스트 인식 모델입니다.",
        "hardware": "OCR 전용 환경 · GPU/CPU 지원",
        "download_size": "공식 모델 약 14MB",
        "license": "Apache License 2.0",
        "copyright": "PaddleOCR contributors",
        "model_url": PADDLEOCR_DOC_URL,
        "classifications": ("저사양 모델", "신뢰할 수 있는 모델"),
    },
}

MODEL_DETAILS[DEFAULT_MODEL]["classifications"] = (
    "권장 모델",
    "저사양 모델",
    "신뢰할 수 있는 모델",
)
MODEL_DETAILS[LARGE_MODEL]["classifications"] = (
    "고사양 모델",
    "신뢰할 수 있는 모델",
)

ALL_MODEL_DETAILS = {**OCR_MODEL_DETAILS, **MODEL_DETAILS}


LIGHT_COLORS = {
    "window": "#f3f3f3",
    "sidebar": "#f8f8f8",
    "card": "#ffffff",
    "card_alt": "#f9f9f9",
    "text": "#1b1b1b",
    "muted": "#616161",
    "border": "#e2e2e2",
    "hover": "#ededed",
    "pressed": "#e5e5e5",
    "input": "#fbfbfb",
    "accent": "#0067c0",
    "accent_hover": "#1975c5",
    "accent_pressed": "#005a9e",
    "accent_soft": "#e8f2fb",
    "danger": "#c42b1c",
    "danger_soft": "#fde7e9",
    "success": "#107c10",
    "warning": "#9d5d00",
}

DARK_COLORS = {
    "window": "#202020",
    "sidebar": "#272727",
    "card": "#2b2b2b",
    "card_alt": "#303030",
    "text": "#f5f5f5",
    "muted": "#b8b8b8",
    "border": "#414141",
    "hover": "#363636",
    "pressed": "#3d3d3d",
    "input": "#333333",
    "accent": "#60cdff",
    "accent_hover": "#7bd5fa",
    "accent_pressed": "#4cc2f1",
    "accent_soft": "#17394a",
    "danger": "#ff99a4",
    "danger_soft": "#442326",
    "success": "#6ccb5f",
    "warning": "#fce100",
}


def prefers_dark_mode() -> bool:
    if sys.platform != "win32":
        return False
    try:
        import winreg

        key_path = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path) as key:
            value, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
        return value == 0
    except OSError:
        return False


def build_stylesheet(dark: bool) -> str:
    c = DARK_COLORS if dark else LIGHT_COLORS
    return f"""
        QWidget {{
            color: {c['text']};
            font-family: "Segoe UI Variable Text", "Segoe UI";
            font-size: 14px;
        }}
        QMainWindow, QDialog, QWidget#appRoot {{ background: {c['window']}; }}
        QFrame#sidebar {{
            background: {c['sidebar']};
            border-right: 1px solid {c['border']};
        }}
        QLabel#logo {{
            color: white;
            background: {c['accent']};
            border-radius: 10px;
            font-size: 18px;
            font-weight: 700;
            qproperty-alignment: AlignCenter;
        }}
        QLabel#appName {{ font-size: 15px; font-weight: 600; }}
        QLabel#appCaption, QLabel[muted="true"] {{ color: {c['muted']}; }}
        QLabel#pageTitle {{ font-size: 28px; font-weight: 650; }}
        QLabel#pageSubtitle {{ color: {c['muted']}; font-size: 14px; }}
        QLabel#sectionTitle {{ font-size: 17px; font-weight: 600; }}
        QLabel#modelTitle {{ font-size: 19px; font-weight: 650; }}
        QLabel#modelTag {{
            color: {c['accent']};
            background: {c['accent_soft']};
            border-radius: 10px;
            padding: 3px 9px;
            font-size: 12px;
            font-weight: 600;
        }}
        QLabel#statusTitle {{ font-size: 22px; font-weight: 650; }}
        QLabel#statusBadge {{
            border-radius: 11px;
            padding: 4px 10px;
            font-size: 12px;
            font-weight: 600;
        }}
        QLabel#statusBadge[state="offline"] {{
            color: {c['muted']}; background: {c['hover']};
        }}
        QLabel#statusBadge[state="starting"] {{
            color: {c['warning']}; background: {c['accent_soft']};
        }}
        QLabel#statusBadge[state="online"] {{
            color: {c['success']}; background: {c['accent_soft']};
        }}
        QFrame[card="true"] {{
            background: {c['card']};
            border: 1px solid {c['border']};
            border-radius: 10px;
        }}
        QFrame#summaryTile {{
            background: {c['card_alt']};
            border: 1px solid {c['border']};
            border-radius: 8px;
        }}
        QFrame#modelDetails {{
            background: {c['card_alt']};
            border: 1px solid {c['border']};
            border-radius: 8px;
        }}
        QLabel#detailKey {{ font-weight: 600; }}
        QPushButton {{
            min-height: 36px;
            padding: 0 14px;
            border: 1px solid {c['border']};
            border-radius: 6px;
            background: {c['card']};
            font-weight: 500;
        }}
        QPushButton:hover {{ background: {c['hover']}; }}
        QPushButton:pressed {{ background: {c['pressed']}; }}
        QPushButton:focus {{ border: 2px solid {c['accent']}; }}
        QPushButton:disabled {{ color: {c['muted']}; background: {c['hover']}; }}
        QPushButton#primaryButton {{
            color: white;
            background: {c['accent']};
            border-color: {c['accent']};
        }}
        QPushButton#primaryButton:hover {{ background: {c['accent_hover']}; }}
        QPushButton#primaryButton:pressed {{ background: {c['accent_pressed']}; }}
        QPushButton#primaryButton:disabled {{
            color: {c['muted']};
            background: {c['hover']};
            border-color: {c['border']};
        }}
        QPushButton#dangerButton {{
            color: {c['danger']};
            background: {c['danger_soft']};
            border-color: {c['danger']};
        }}
        QPushButton#linkButton {{
            min-height: 30px;
            padding: 0 6px;
            color: {c['accent']};
            background: transparent;
            border: none;
            font-weight: 600;
        }}
        QPushButton#linkButton:hover {{
            color: {c['accent_hover']};
            background: {c['accent_soft']};
        }}
        QPushButton#navButton {{
            min-height: 42px;
            padding: 0 12px;
            border: none;
            border-radius: 6px;
            background: transparent;
            text-align: left;
            font-weight: 500;
        }}
        QPushButton#navButton:hover {{ background: {c['hover']}; }}
        QPushButton#navButton:checked {{
            background: {c['accent_soft']};
            color: {c['accent']};
            font-weight: 600;
        }}
        QPushButton#navButton[compact="true"] {{
            padding: 0;
            text-align: center;
        }}
        QLineEdit, QComboBox, QSpinBox {{
            min-height: 36px;
            padding: 0 10px;
            background: {c['input']};
            border: 1px solid {c['border']};
            border-bottom: 2px solid {c['muted']};
            border-radius: 5px;
            selection-background-color: {c['accent']};
        }}
        QLineEdit:focus, QComboBox:focus, QSpinBox:focus {{
            border-bottom: 2px solid {c['accent']};
        }}
        QComboBox::drop-down {{ border: none; width: 28px; }}
        QComboBox QAbstractItemView {{
            background: {c['card']};
            border: 1px solid {c['border']};
            selection-background-color: {c['accent_soft']};
            selection-color: {c['text']};
            outline: none;
        }}
        QPlainTextEdit {{
            background: {c['card_alt']};
            border: 1px solid {c['border']};
            border-radius: 6px;
            padding: 8px;
            font-family: "Cascadia Mono", "Consolas";
            font-size: 12px;
        }}
        QProgressBar {{
            min-height: 6px;
            max-height: 6px;
            border: none;
            border-radius: 3px;
            background: {c['hover']};
            text-align: center;
        }}
        QProgressBar::chunk {{
            border-radius: 3px;
            background: {c['accent']};
        }}
        QScrollArea {{ border: none; background: {c['window']}; }}
        QScrollArea QWidget#qt_scrollarea_viewport,
        QWidget#settingsScrollContent {{ background: {c['window']}; }}
        QScrollBar:vertical {{
            background: transparent; width: 10px; margin: 2px;
        }}
        QScrollBar::handle:vertical {{
            background: {c['muted']}; min-height: 30px; border-radius: 4px;
        }}
        QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0; }}
    """


def fluent_icon(glyph: str, dark: bool) -> QIcon:
    pixmap = QPixmap(48, 48)
    pixmap.fill(Qt.GlobalColor.transparent)
    painter = QPainter(pixmap)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setPen(QColor(DARK_COLORS["accent"] if dark else LIGHT_COLORS["accent"]))
    font = QFont("Segoe Fluent Icons")
    font.setPixelSize(28)
    painter.setFont(font)
    painter.drawText(pixmap.rect(), Qt.AlignmentFlag.AlignCenter, glyph)
    painter.end()
    return QIcon(pixmap)


class CollapsibleSidebar(QFrame):
    hover_changed = Signal(bool)

    def enterEvent(self, event) -> None:
        super().enterEvent(event)
        self.hover_changed.emit(True)

    def leaveEvent(self, event) -> None:
        super().leaveEvent(event)
        self.hover_changed.emit(False)


class WorkerSignals(QObject):
    succeeded = Signal(object)
    failed = Signal(str)


class StorageWorker(QRunnable):
    def __init__(self, operation: Callable[[], object]) -> None:
        super().__init__()
        self.operation = operation
        self.signals = WorkerSignals()

    @Slot()
    def run(self) -> None:
        try:
            self.signals.succeeded.emit(self.operation())
        except Exception as error:  # surfaced in the UI with the operation context
            self.signals.failed.emit(str(error))


def card() -> tuple[QFrame, QVBoxLayout]:
    frame = QFrame()
    frame.setProperty("card", True)
    layout = QVBoxLayout(frame)
    layout.setContentsMargins(22, 20, 22, 20)
    layout.setSpacing(14)
    return frame, layout


def page_heading(title: str, subtitle: str) -> QWidget:
    header = QWidget()
    layout = QVBoxLayout(header)
    layout.setContentsMargins(0, 0, 0, 0)
    layout.setSpacing(4)
    title_label = QLabel(title)
    title_label.setObjectName("pageTitle")
    subtitle_label = QLabel(subtitle)
    subtitle_label.setObjectName("pageSubtitle")
    subtitle_label.setWordWrap(True)
    layout.addWidget(title_label)
    layout.addWidget(subtitle_label)
    return header


class DesktopWindow(QMainWindow):
    def __init__(self) -> None:
        super().__init__()
        self.source_dir = Path(__file__).resolve().parent
        self.project_dir = self.source_dir.parent
        self.settings = load_settings()
        self.model_page_seen = bool(self.settings.get("model_page_seen", False))
        self.dark_mode = prefers_dark_mode()
        self.sidebar_pinned = bool(self.settings.get("sidebar_pinned", False))
        self.sidebar_expanded = self.sidebar_pinned
        self.server_owned = False
        self.control_token: str | None = None
        self.last_online = False
        self.last_health_port: int | None = None
        self.settings_deleted = False
        self.health_reply: QNetworkReply | None = None
        self.shutdown_reply: QNetworkReply | None = None
        self.closing_after_stop = False
        self.active_download_model: str | None = None
        self.active_download_is_update = False
        self.download_cancel_requested = False
        self._storage_workers: set[StorageWorker] = set()

        self.network = QNetworkAccessManager(self)
        self.process = QProcess(self)
        self.process.setProcessChannelMode(QProcess.ProcessChannelMode.MergedChannels)
        self.process.readyReadStandardOutput.connect(self._read_process_output)
        self.process.stateChanged.connect(self._process_state_changed)
        self.process.finished.connect(self._process_finished)
        self.process.errorOccurred.connect(self._process_error)

        self.download_process = QProcess(self)
        self.download_process.setProcessChannelMode(QProcess.ProcessChannelMode.MergedChannels)
        self.download_process.readyReadStandardOutput.connect(self._read_download_output)
        self.download_process.finished.connect(self._download_finished)
        self.download_process.errorOccurred.connect(self._download_error)

        self.thread_pool = QThreadPool.globalInstance()
        self.health_timer = QTimer(self)
        self.health_timer.setInterval(HEALTH_INTERVAL_MS)
        self.health_timer.timeout.connect(self.poll_server)

        self.setWindowTitle(APP_NAME)
        self.resize(1040, 720)
        self.setMinimumSize(860, 620)
        self._build_ui()
        self._load_form_values()
        self._refresh_summary()
        self._refresh_model_cards()
        self._set_server_state("offline", "서버가 중지되어 있습니다", "설정을 확인한 뒤 서버를 시작하세요.")
        if not self.model_page_seen:
            self.model_page_seen = True
            self._select_page(2)
        self.health_timer.start()
        QTimer.singleShot(100, self.poll_server)

    def _build_ui(self) -> None:
        root = QWidget()
        root.setObjectName("appRoot")
        root_layout = QHBoxLayout(root)
        root_layout.setContentsMargins(0, 0, 0, 0)
        root_layout.setSpacing(0)
        root_layout.addWidget(self._build_sidebar())

        self.pages = QStackedWidget()
        self.pages.addWidget(self._build_home_page())
        self.pages.addWidget(self._build_settings_page())
        self.pages.addWidget(self._build_models_page())
        self.pages.addWidget(self._build_storage_page())
        root_layout.addWidget(self.pages, 1)
        self.setCentralWidget(root)

    def _build_sidebar(self) -> QWidget:
        sidebar = CollapsibleSidebar()
        sidebar.setObjectName("sidebar")
        self.sidebar = sidebar
        sidebar.hover_changed.connect(self._sidebar_hover_changed)
        layout = QVBoxLayout(sidebar)
        layout.setContentsMargins(16, 18, 16, 18)
        layout.setSpacing(8)

        brand = QHBoxLayout()
        logo = QLabel("V")
        logo.setObjectName("logo")
        logo.setFixedSize(40, 40)
        brand_text_widget = QWidget()
        brand_text = QVBoxLayout(brand_text_widget)
        brand_text.setContentsMargins(0, 0, 0, 0)
        brand_text.setSpacing(0)
        name = QLabel("Video Translator")
        name.setObjectName("appName")
        caption = QLabel("로컬 번역 도구")
        caption.setObjectName("appCaption")
        brand_text.addWidget(name)
        brand_text.addWidget(caption)
        brand.addWidget(logo)
        brand.addWidget(brand_text_widget)
        brand.addStretch(1)
        self.sidebar_brand_text = brand_text_widget
        layout.addLayout(brand)
        layout.addSpacing(18)

        self.nav_group = QButtonGroup(self)
        self.nav_group.setExclusive(True)
        self.nav_buttons: list[QPushButton] = []
        self.nav_items: list[tuple[QPushButton, str]] = []
        navigation = (
            ("홈", "\ue80f"),
            ("서버 설정", "\ue713"),
            ("모델 관리", "\ue896"),
            ("저장 공간", "\ue74e"),
        )
        for index, (label, glyph) in enumerate(navigation):
            button = QPushButton(label)
            button.setObjectName("navButton")
            button.setCheckable(True)
            button.setCursor(Qt.CursorShape.PointingHandCursor)
            button.setIcon(fluent_icon(glyph, self.dark_mode))
            button.setIconSize(QSize(20, 20))
            button.setToolTip(label)
            self.nav_group.addButton(button, index)
            self.nav_buttons.append(button)
            self.nav_items.append((button, label))
            layout.addWidget(button)
            if index == 0:
                button.setChecked(True)
        self.nav_group.idClicked.connect(self._show_page)
        layout.addStretch(1)

        self.sidebar_pin_button = QPushButton()
        self.sidebar_pin_button.setObjectName("navButton")
        self.sidebar_pin_button.setIcon(fluent_icon("\ue718", self.dark_mode))
        self.sidebar_pin_button.setIconSize(QSize(20, 20))
        self.sidebar_pin_button.setCursor(Qt.CursorShape.PointingHandCursor)
        self.sidebar_pin_button.clicked.connect(self._toggle_sidebar_pin)
        layout.addWidget(self.sidebar_pin_button)

        self.sidebar_version = QLabel("Desktop preview · PySide6")
        self.sidebar_version.setProperty("muted", True)
        self.sidebar_version.setWordWrap(True)
        layout.addWidget(self.sidebar_version)

        self.sidebar_animation = QVariantAnimation(self)
        self.sidebar_animation.setDuration(SIDEBAR_ANIMATION_MS)
        self.sidebar_animation.setEasingCurve(QEasingCurve.Type.OutCubic)
        self.sidebar_animation.valueChanged.connect(self._sidebar_width_changed)
        self._set_sidebar_expanded(self.sidebar_pinned, animate=False)
        return sidebar

    def _sidebar_hover_changed(self, hovered: bool) -> None:
        if hovered:
            self._set_sidebar_expanded(True)
        elif not self.sidebar_pinned:
            self._set_sidebar_expanded(False)

    def _toggle_sidebar_pin(self) -> None:
        self.sidebar_pinned = not self.sidebar_pinned
        expanded = self.sidebar_pinned or self.sidebar.underMouse()
        self._set_sidebar_expanded(expanded)
        try:
            save_settings(self._settings_data())
            self.settings_deleted = False
        except OSError as error:
            self._append_log(f"사이드바 설정 저장 실패: {error}")

    def _set_sidebar_expanded(self, expanded: bool, *, animate: bool = True) -> None:
        self.sidebar_expanded = expanded
        self._update_sidebar_content()
        target = SIDEBAR_EXPANDED_WIDTH if expanded else SIDEBAR_COLLAPSED_WIDTH
        if not animate:
            self.sidebar.setFixedWidth(target)
            return
        self.sidebar_animation.stop()
        self.sidebar_animation.setStartValue(self.sidebar.width())
        self.sidebar_animation.setEndValue(target)
        self.sidebar_animation.start()

    def _sidebar_width_changed(self, value: object) -> None:
        self.sidebar.setFixedWidth(int(value))

    def _update_sidebar_content(self) -> None:
        expanded = self.sidebar_expanded
        self.sidebar_brand_text.setVisible(expanded)
        self.sidebar_version.setVisible(expanded)
        for button, label in self.nav_items:
            button.setText(label if expanded else "")
            button.setProperty("compact", not expanded)
            button.style().unpolish(button)
            button.style().polish(button)

        pin_label = "사이드바 고정 해제" if self.sidebar_pinned else "사이드바 고정"
        self.sidebar_pin_button.setText(pin_label if expanded else "")
        self.sidebar_pin_button.setToolTip(pin_label)
        self.sidebar_pin_button.setProperty("compact", not expanded)
        self.sidebar_pin_button.style().unpolish(self.sidebar_pin_button)
        self.sidebar_pin_button.style().polish(self.sidebar_pin_button)

    def _page_container(self) -> tuple[QWidget, QVBoxLayout]:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(32, 28, 32, 28)
        layout.setSpacing(20)
        return page, layout

    def _build_home_page(self) -> QWidget:
        page, layout = self._page_container()
        layout.addWidget(page_heading("영상 번역 서버", "확장 프로그램이 사용할 OCR·번역 서버를 관리합니다."))

        status_card, status_layout = card()
        badge_row = QHBoxLayout()
        self.status_badge = QLabel("중지됨")
        self.status_badge.setObjectName("statusBadge")
        self.status_badge.setProperty("state", "offline")
        badge_row.addWidget(self.status_badge, 0, Qt.AlignmentFlag.AlignLeft)
        badge_row.addStretch(1)
        status_layout.addLayout(badge_row)
        self.status_title = QLabel()
        self.status_title.setObjectName("statusTitle")
        self.status_detail = QLabel()
        self.status_detail.setProperty("muted", True)
        self.status_detail.setWordWrap(True)
        status_layout.addWidget(self.status_title)
        status_layout.addWidget(self.status_detail)

        actions = QHBoxLayout()
        actions.setSpacing(10)
        self.start_button = QPushButton("서버 시작")
        self.start_button.setObjectName("primaryButton")
        self.start_button.clicked.connect(self.start_server)
        self.stop_button = QPushButton("서버 중지")
        self.stop_button.clicked.connect(self.stop_server)
        self.stop_button.setEnabled(False)
        extension_button = QPushButton("확장 프로그램 폴더 열기")
        extension_button.clicked.connect(self.open_extension)
        actions.addWidget(self.start_button)
        actions.addWidget(self.stop_button)
        actions.addWidget(extension_button)
        actions.addStretch(1)
        status_layout.addLayout(actions)
        layout.addWidget(status_card)

        summary_card, summary_layout = card()
        summary_title = QLabel("현재 구성")
        summary_title.setObjectName("sectionTitle")
        summary_layout.addWidget(summary_title)
        tiles = QHBoxLayout()
        tiles.setSpacing(10)
        language_tile, self.language_summary = self._summary_tile("번역 방향")
        model_tile, self.model_summary = self._summary_tile("번역 모델")
        output_tile, self.output_summary = self._summary_tile("결과 저장")
        tiles.addWidget(language_tile, 1)
        tiles.addWidget(model_tile, 1)
        tiles.addWidget(output_tile, 1)
        summary_layout.addLayout(tiles)
        layout.addWidget(summary_card)

        log_card, log_layout = card()
        log_header = QHBoxLayout()
        log_title = QLabel("서버 활동")
        log_title.setObjectName("sectionTitle")
        clear_button = QPushButton("로그 지우기")
        clear_button.clicked.connect(self.clear_logs)
        log_header.addWidget(log_title)
        log_header.addStretch(1)
        log_header.addWidget(clear_button)
        log_layout.addLayout(log_header)
        self.log_text = QPlainTextEdit()
        self.log_text.setReadOnly(True)
        self.log_text.document().setMaximumBlockCount(MAX_LOG_BLOCKS)
        self.log_text.setPlaceholderText("서버를 시작하면 활동 로그가 여기에 표시됩니다.")
        log_layout.addWidget(self.log_text, 1)
        layout.addWidget(log_card, 1)
        return page

    def _summary_tile(self, title: str) -> tuple[QFrame, QLabel]:
        tile = QFrame()
        tile.setObjectName("summaryTile")
        tile_layout = QVBoxLayout(tile)
        tile_layout.setContentsMargins(14, 12, 14, 12)
        tile_layout.setSpacing(5)
        title_label = QLabel(title)
        title_label.setProperty("muted", True)
        value_label = QLabel()
        value_label.setWordWrap(True)
        value_label.setStyleSheet("font-weight: 600;")
        tile_layout.addWidget(title_label)
        tile_layout.addWidget(value_label)
        return tile, value_label

    def _build_settings_page(self) -> QWidget:
        page, page_layout = self._page_container()
        page_layout.addWidget(page_heading("서버 설정", "언어, 모델과 실행 경로는 다음 서버 시작부터 적용됩니다."))

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        content = QWidget()
        content.setObjectName("settingsScrollContent")
        content_layout = QVBoxLayout(content)
        content_layout.setContentsMargins(0, 0, 8, 0)
        content_layout.setSpacing(16)

        translation_card, translation_layout = card()
        title = QLabel("번역")
        title.setObjectName("sectionTitle")
        translation_layout.addWidget(title)
        language_grid = QGridLayout()
        language_grid.setHorizontalSpacing(12)
        language_grid.setVerticalSpacing(7)
        self.source_combo = QComboBox()
        self.source_combo.addItems(LANGUAGES)
        self.target_combo = QComboBox()
        self.target_combo.addItems(LANGUAGES)
        swap_button = QPushButton("⇄")
        swap_button.setFixedWidth(44)
        swap_button.setToolTip("원문과 번역 언어 바꾸기")
        swap_button.clicked.connect(self._swap_languages)
        language_grid.addWidget(QLabel("원문 언어"), 0, 0)
        language_grid.addWidget(QLabel("번역 언어"), 0, 2)
        language_grid.addWidget(self.source_combo, 1, 0)
        language_grid.addWidget(swap_button, 1, 1)
        language_grid.addWidget(self.target_combo, 1, 2)
        language_grid.setColumnStretch(0, 1)
        language_grid.setColumnStretch(2, 1)
        translation_layout.addLayout(language_grid)

        model_label = QLabel("번역 모델")
        self.model_combo = QComboBox()
        self._populate_models()
        model_note = QLabel("8GB VRAM 환경에는 Hy-MT2 1.8B를 권장합니다. 7B는 설치된 경우에만 표시됩니다.")
        model_note.setProperty("muted", True)
        model_note.setWordWrap(True)
        translation_layout.addWidget(model_label)
        translation_layout.addWidget(self.model_combo)
        translation_layout.addWidget(model_note)
        content_layout.addWidget(translation_card)

        paths_card, paths_layout = card()
        paths_title = QLabel("경로 및 연결")
        paths_title.setObjectName("sectionTitle")
        paths_layout.addWidget(paths_title)
        self.output_edit = QLineEdit()
        self.translation_python_edit = QLineEdit()
        self.port_spin = QSpinBox()
        self.port_spin.setRange(1, 65535)
        self.port_spin.setFixedWidth(150)
        self.port_spin.valueChanged.connect(self._port_changed)
        self.settings_controls: list[QWidget] = [
            self.source_combo,
            self.target_combo,
            swap_button,
            self.model_combo,
            self.output_edit,
            self.translation_python_edit,
            self.port_spin,
        ]
        paths_layout.addLayout(self._path_row("결과 저장 폴더", self.output_edit, self._choose_output))
        paths_layout.addLayout(
            self._path_row("번역 Python", self.translation_python_edit, self._choose_python)
        )
        paths_layout.addWidget(QLabel("서버 포트"))
        paths_layout.addWidget(self.port_spin, 0, Qt.AlignmentFlag.AlignLeft)
        content_layout.addWidget(paths_card)

        save_row = QHBoxLayout()
        save_row.addStretch(1)
        save_button = QPushButton("설정 저장")
        save_button.setObjectName("primaryButton")
        save_button.clicked.connect(self._save_settings_from_form)
        save_row.addWidget(save_button)
        content_layout.addLayout(save_row)
        content_layout.addStretch(1)
        scroll.setWidget(content)
        page_layout.addWidget(scroll, 1)
        return page

    def _path_row(self, label: str, edit: QLineEdit, callback: Callable[[], None]) -> QVBoxLayout:
        layout = QVBoxLayout()
        layout.setSpacing(7)
        layout.addWidget(QLabel(label))
        row = QHBoxLayout()
        row.setSpacing(8)
        row.addWidget(edit, 1)
        browse = QPushButton("찾아보기")
        browse.clicked.connect(callback)
        row.addWidget(browse)
        self.settings_controls.append(browse) if hasattr(self, "settings_controls") else None
        layout.addLayout(row)
        return layout

    def _build_models_page(self) -> QWidget:
        page, layout = self._page_container()
        layout.addWidget(
            page_heading(
                "모델 관리",
                "기능별 모델을 선택하고 필요한 언어 인식 모델을 추가합니다.",
            )
        )

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        content = QWidget()
        content.setObjectName("settingsScrollContent")
        content_layout = QVBoxLayout(content)
        content_layout.setContentsMargins(0, 0, 8, 0)
        content_layout.setSpacing(14)

        self.model_category_controls: dict[str, dict[str, object]] = {}
        self.recognition_dialog_rows: dict[str, dict[str, QWidget]] = {}

        content_layout.addWidget(
            self._build_model_category_card(
                "translation",
                "번역 모델",
                "OCR 결과를 목표 언어로 번역하는 모델",
                MODEL_DETAILS,
            )
        )
        content_layout.addWidget(
            self._build_model_category_card(
                "detection",
                "텍스트 탐지 모델",
                "영상 프레임에서 글자가 있는 영역을 찾는 모델",
                {"PP-OCRv6_small_det": OCR_MODEL_DETAILS["PP-OCRv6_small_det"]},
            )
        )
        content_layout.addWidget(self._build_recognition_category_card())
        content_layout.addWidget(self._build_model_legend())

        content_layout.addStretch(1)
        scroll.setWidget(content)
        layout.addWidget(scroll, 1)
        return page

    def _build_model_category_card(
        self,
        category: str,
        title: str,
        subtitle: str,
        models: dict[str, dict],
    ) -> QFrame:
        model_card, model_layout = card()
        header = QHBoxLayout()
        text = QVBoxLayout()
        text.setSpacing(3)
        title_label = QLabel(title)
        title_label.setObjectName("sectionTitle")
        subtitle_label = QLabel(subtitle)
        subtitle_label.setProperty("muted", True)
        text.addWidget(title_label)
        text.addWidget(subtitle_label)
        header.addLayout(text, 1)
        model_layout.addLayout(header)

        selector = QComboBox()
        selector.setMinimumWidth(210)
        selector.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)
        for model_id, details in models.items():
            selector.addItem(details["title"], model_id)
        status = QLabel()
        status.setProperty("muted", True)
        action = QPushButton("다운로드")
        action.setObjectName("primaryButton")
        details_button = QPushButton("▼")
        details_button.setFixedWidth(42)
        details_button.setToolTip("모델 상세 정보")
        controls_row = QHBoxLayout()
        controls_row.setSpacing(8)
        controls_row.addWidget(selector, 1)
        controls_row.addWidget(status)
        controls_row.addWidget(action)
        controls_row.addWidget(details_button)
        model_layout.addLayout(controls_row)

        progress = QProgressBar()
        progress.setRange(0, 0)
        progress.setTextVisible(False)
        progress.hide()
        model_layout.addWidget(progress)

        detail_panel, detail_labels = self._build_dynamic_model_detail()
        detail_panel.hide()
        model_layout.addWidget(detail_panel)
        controls: dict[str, object] = {
            "selector": selector,
            "status": status,
            "action": action,
            "progress": progress,
            "details_button": details_button,
            "detail_panel": detail_panel,
            "detail_labels": detail_labels,
        }
        self.model_category_controls[category] = controls
        detail_labels["link"].clicked.connect(
            lambda _checked=False, selected_category=category: self._open_category_model_link(
                selected_category
            )
        )
        selector.currentIndexChanged.connect(
            lambda _index, selected_category=category: self._category_model_changed(
                selected_category
            )
        )
        action.clicked.connect(
            lambda _checked=False, selected_category=category: self._model_action(
                self.model_category_controls[selected_category]["selector"].currentData()
            )
        )
        details_button.clicked.connect(
            lambda _checked=False, selected_category=category: self._toggle_category_details(
                selected_category
            )
        )
        self._category_model_changed(category)
        return model_card

    def _build_recognition_category_card(self) -> QFrame:
        model_card, model_layout = card()
        header = QHBoxLayout()
        text = QVBoxLayout()
        text.setSpacing(3)
        title = QLabel("언어별 인식 모델")
        title.setObjectName("sectionTitle")
        subtitle = QLabel("원문 언어에 맞는 글자를 읽는 모델")
        subtitle.setProperty("muted", True)
        text.addWidget(title)
        text.addWidget(subtitle)
        header.addLayout(text, 1)
        model_layout.addLayout(header)
        self.recognition_summary = QLabel()
        self.recognition_summary.setProperty("muted", True)
        manage = QPushButton("언어 모델 추가")
        manage.setObjectName("primaryButton")
        manage.clicked.connect(self._open_recognition_models)
        controls_row = QHBoxLayout()
        controls_row.addStretch(1)
        controls_row.addWidget(self.recognition_summary)
        controls_row.addWidget(manage)
        model_layout.addLayout(controls_row)
        return model_card

    def _build_dynamic_model_detail(self) -> tuple[QFrame, dict[str, QLabel]]:
        panel = QFrame()
        panel.setObjectName("modelDetails")
        detail_layout = QVBoxLayout(panel)
        detail_layout.setContentsMargins(16, 15, 16, 15)
        detail_layout.setSpacing(10)
        labels: dict[str, QLabel] = {}
        for key in ("description", "classifications"):
            label = QLabel()
            label.setWordWrap(True)
            if key == "classifications":
                label.setObjectName("modelTag")
                label.setSizePolicy(QSizePolicy.Policy.Maximum, QSizePolicy.Policy.Preferred)
            labels[key] = label
            detail_layout.addWidget(label, 0, Qt.AlignmentFlag.AlignLeft)
        grid = QGridLayout()
        for row, (key, title) in enumerate(
            (("hardware", "권장 사양"), ("download_size", "다운로드"), ("license", "라이선스"), ("copyright", "저작권"))
        ):
            key_label = QLabel(title)
            key_label.setObjectName("detailKey")
            value = QLabel()
            value.setProperty("muted", True)
            value.setWordWrap(True)
            labels[key] = value
            grid.addWidget(key_label, row, 0, Qt.AlignmentFlag.AlignTop)
            grid.addWidget(value, row, 1)
        grid.setColumnStretch(1, 1)
        detail_layout.addLayout(grid)
        link = QPushButton("공식 정보 열기")
        link.setObjectName("linkButton")
        labels["link"] = link
        detail_layout.addWidget(link, 0, Qt.AlignmentFlag.AlignLeft)
        return panel, labels

    def _category_model_changed(self, category: str) -> None:
        controls = self.model_category_controls[category]
        model_id = controls["selector"].currentData()
        details = ALL_MODEL_DETAILS[model_id]
        labels = controls["detail_labels"]
        for key in ("description", "hardware", "download_size", "license", "copyright"):
            labels[key].setText(details[key])
        labels["classifications"].setText("  ·  ".join(details["classifications"]))
        if category == "translation" and self._model_is_installed(model_id):
            self._populate_models(model_id)
            self._refresh_summary()
        self._refresh_model_cards()

    def _open_category_model_link(self, category: str) -> None:
        selector = self.model_category_controls[category]["selector"]
        model_id = selector.currentData()
        QDesktopServices.openUrl(QUrl(ALL_MODEL_DETAILS[model_id]["model_url"]))

    def _toggle_category_details(self, category: str) -> None:
        controls = self.model_category_controls[category]
        panel = controls["detail_panel"]
        show = panel.isHidden()
        panel.setVisible(show)
        controls["details_button"].setText("▲" if show else "▼")

    def _build_model_legend(self) -> QWidget:
        legend = QWidget()
        layout = QHBoxLayout(legend)
        layout.setContentsMargins(2, 4, 2, 4)
        layout.setSpacing(18)
        for icon, text in (
            ("✓", "신뢰할 수 있는 공식 모델"),
            ("◔", "저사양 모델"),
            ("◆", "고사양 모델"),
            ("★", "권장 모델"),
        ):
            label = QLabel(f"{icon}  {text}")
            label.setProperty("muted", True)
            label.setToolTip(text)
            layout.addWidget(label)
        layout.addStretch(1)
        return legend

    def _open_recognition_models(self) -> None:
        dialog = QDialog(self)
        dialog.setWindowTitle("언어 인식 모델 추가")
        dialog.resize(860, 690)
        root = QVBoxLayout(dialog)
        root.setContentsMargins(24, 22, 24, 22)
        root.setSpacing(14)
        title = QLabel("설치할 언어 모델 선택")
        title.setObjectName("pageTitle")
        root.addWidget(title)
        search = QLineEdit()
        search.setPlaceholderText("언어 또는 모델 이름 검색…")
        root.addWidget(search)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        content = QWidget()
        content.setObjectName("settingsScrollContent")
        content_layout = QVBoxLayout(content)
        content_layout.setContentsMargins(0, 0, 8, 0)
        content_layout.setSpacing(10)
        recognition_ids = (
            "PP-OCRv6_small_rec",
            "korean_PP-OCRv5_mobile_rec",
            "en_PP-OCRv5_mobile_rec",
        )
        self.recognition_dialog_rows = {}
        for model_id in recognition_ids:
            details = OCR_MODEL_DETAILS[model_id]
            row_card, row_layout = card()
            row = QHBoxLayout()
            text = QVBoxLayout()
            name = QLabel(details["tag"])
            name.setObjectName("sectionTitle")
            model_name = QLabel(details["title"])
            model_name.setProperty("muted", True)
            text.addWidget(name)
            text.addWidget(model_name)
            row.addLayout(text, 1)
            status = QLabel()
            status.setProperty("muted", True)
            action = QPushButton()
            details_button = QPushButton("▼")
            details_button.setFixedWidth(42)
            row.addWidget(status)
            row.addWidget(action)
            row.addWidget(details_button)
            row_layout.addLayout(row)
            progress = QProgressBar()
            progress.setRange(0, 0)
            progress.setTextVisible(False)
            progress.hide()
            row_layout.addWidget(progress)
            detail_panel, labels = self._build_dynamic_model_detail()
            for key in ("description", "hardware", "download_size", "license", "copyright"):
                labels[key].setText(details[key])
            labels["classifications"].setText("  ·  ".join(details["classifications"]))
            labels["link"].clicked.connect(
                lambda _checked=False, destination=details["model_url"]: QDesktopServices.openUrl(
                    QUrl(destination)
                )
            )
            detail_panel.hide()
            row_layout.addWidget(detail_panel)
            action.clicked.connect(
                lambda _checked=False, selected_model=model_id: self._model_action(selected_model)
            )
            details_button.clicked.connect(
                lambda _checked=False, panel=detail_panel, button=details_button: self._toggle_model_panel(
                    panel, button
                )
            )
            self.recognition_dialog_rows[model_id] = {
                "card": row_card,
                "status": status,
                "action": action,
                "progress": progress,
            }
            content_layout.addWidget(row_card)
        content_layout.addStretch(1)
        scroll.setWidget(content)
        root.addWidget(scroll, 1)
        root.addWidget(self._build_model_legend())
        close_button = QPushButton("닫기")
        close_button.clicked.connect(dialog.accept)
        root.addWidget(close_button, 0, Qt.AlignmentFlag.AlignRight)

        def filter_rows(query: str) -> None:
            normalized = query.strip().casefold()
            for model_id, widgets in self.recognition_dialog_rows.items():
                details = OCR_MODEL_DETAILS[model_id]
                searchable = f"{model_id} {details['title']} {details['tag']}".casefold()
                widgets["card"].setVisible(not normalized or normalized in searchable)

        search.textChanged.connect(filter_rows)
        self._refresh_model_cards()
        dialog.exec()
        self.recognition_dialog_rows = {}

    def _toggle_model_panel(self, panel: QFrame, button: QPushButton) -> None:
        show = panel.isHidden()
        panel.setVisible(show)
        button.setText("▲" if show else "▼")

    def _build_storage_page(self) -> QWidget:
        page, layout = self._page_container()
        layout.addWidget(page_heading("저장 공간", "생성된 결과와 로컬 모델 데이터를 안전하게 관리합니다."))

        cache_card, cache_layout = card()
        cache_title = QLabel("작업 캐시")
        cache_title.setObjectName("sectionTitle")
        cache_text = QLabel("OCR·번역 결과를 지웁니다. 다운로드된 모델과 앱 설정은 유지됩니다.")
        cache_text.setProperty("muted", True)
        cache_text.setWordWrap(True)
        self.clear_cache_button = QPushButton("캐시 지우기")
        self.clear_cache_button.clicked.connect(self.clear_cache)
        cache_layout.addWidget(cache_title)
        cache_layout.addWidget(cache_text)
        cache_layout.addWidget(self.clear_cache_button, 0, Qt.AlignmentFlag.AlignLeft)
        layout.addWidget(cache_card)

        delete_card, delete_layout = card()
        delete_title = QLabel("모든 로컬 데이터")
        delete_title.setObjectName("sectionTitle")
        delete_text = QLabel(
            "작업 결과, 앱 설정과 지원되는 Hy-MT 모델을 삭제합니다. 모델은 다시 다운로드해야 합니다."
        )
        delete_text.setProperty("muted", True)
        delete_text.setWordWrap(True)
        self.delete_data_button = QPushButton("모든 데이터 삭제")
        self.delete_data_button.setObjectName("dangerButton")
        self.delete_data_button.clicked.connect(self.delete_all_data)
        delete_layout.addWidget(delete_title)
        delete_layout.addWidget(delete_text)
        delete_layout.addWidget(self.delete_data_button, 0, Qt.AlignmentFlag.AlignLeft)
        layout.addWidget(delete_card)

        note = QLabel("서버가 완전히 중지된 상태에서만 저장 공간을 정리할 수 있습니다.")
        note.setProperty("muted", True)
        note.setWordWrap(True)
        layout.addWidget(note)
        layout.addStretch(1)
        return page

    def _show_page(self, index: int) -> None:
        self.pages.setCurrentIndex(index)

    def _select_page(self, index: int) -> None:
        self.pages.setCurrentIndex(index)
        if 0 <= index < len(self.nav_buttons):
            self.nav_buttons[index].setChecked(True)

    def _populate_models(self, selected: str | None = None) -> None:
        if not hasattr(self, "model_combo"):
            return
        selected_model = selected or self.model_combo.currentData() or DEFAULT_MODEL
        self.model_combo.clear()
        for model_id in available_models():
            self.model_combo.addItem(MODEL_LABELS[model_id], model_id)
        index = self.model_combo.findData(selected_model)
        self.model_combo.setCurrentIndex(index if index >= 0 else 0)

    def _download_is_alive(self) -> bool:
        return self.download_process.state() != QProcess.ProcessState.NotRunning

    def _model_is_installed(self, model_id: str) -> bool:
        if model_id in OCR_MODEL_NAMES:
            return ocr_model_is_cached(model_id)
        return model_is_cached(model_id)

    def _refresh_model_cards(self) -> None:
        if not hasattr(self, "model_category_controls"):
            return
        download_alive = self._download_is_alive()
        server_busy = self.last_online or self._process_is_alive()
        for controls in self.model_category_controls.values():
            model_id = controls["selector"].currentData()
            self._apply_model_control_state(
                model_id,
                controls["status"],
                controls["action"],
                controls["progress"],
                download_alive,
                server_busy,
            )
        for model_id, widgets in self.recognition_dialog_rows.items():
            self._apply_model_control_state(
                model_id,
                widgets["status"],
                widgets["action"],
                widgets["progress"],
                download_alive,
                server_busy,
            )
        if hasattr(self, "recognition_summary"):
            recognition_ids = (
                "PP-OCRv6_small_rec",
                "korean_PP-OCRv5_mobile_rec",
                "en_PP-OCRv5_mobile_rec",
            )
            installed_count = sum(
                self._model_is_installed(model_id) for model_id in recognition_ids
            )
            self.recognition_summary.setText(
                f"{installed_count}/{len(recognition_ids)} 설치됨"
            )

    def _apply_model_control_state(
        self,
        model_id: str,
        status: QLabel,
        button: QPushButton,
        progress: QProgressBar,
        download_alive: bool,
        server_busy: bool,
    ) -> None:
        active = download_alive and model_id == self.active_download_model
        installed = self._model_is_installed(model_id)
        progress.setVisible(active)
        if active:
            status.setText("업데이트 중…" if self.active_download_is_update else "다운로드 중…")
            button.setText("작업 취소")
            button.setEnabled(True)
        elif installed:
            status.setText("설치됨")
            button.setText("업데이트")
            button.setEnabled(not download_alive and not server_busy)
        else:
            status.setText("설치되지 않음")
            button.setText("다운로드")
            button.setEnabled(not download_alive and not server_busy)

    def _model_action(self, model_id: str) -> None:
        if self._download_is_alive():
            if model_id == self.active_download_model:
                answer = QMessageBox.question(self, APP_NAME, "진행 중인 모델 다운로드를 취소할까요?")
                if answer == QMessageBox.StandardButton.Yes:
                    self._cancel_model_download()
            return
        if self.last_online or self._process_is_alive():
            QMessageBox.warning(self, APP_NAME, "모델을 다운로드하려면 먼저 서버를 중지하세요.")
            return
        is_ocr_model = model_id in OCR_MODEL_NAMES
        installed = self._model_is_installed(model_id)
        if installed:
            answer = QMessageBox.question(
                self,
                APP_NAME,
                f"{ALL_MODEL_DETAILS[model_id]['title']} 모델을 최신 파일로 다시 다운로드할까요?",
            )
            if answer != QMessageBox.StandardButton.Yes:
                return

        python_path = (
            self.project_dir / ".venv-ocr" / "Scripts" / "python.exe"
            if is_ocr_model
            else Path(self.translation_python_edit.text()).expanduser().resolve()
        )
        if not python_path.is_file():
            environment_name = "OCR" if is_ocr_model else "번역"
            self._error(
                "모델 다운로드를 시작할 수 없습니다.",
                f"{environment_name} Python을 찾을 수 없습니다:\n{python_path}",
            )
            return

        environment = QProcessEnvironment.systemEnvironment()
        environment.insert("PYTHONUNBUFFERED", "1")
        environment.insert("PYTHONUTF8", "1")
        environment.insert("HF_HUB_DISABLE_PROGRESS_BARS", "1")
        self.download_process.setProcessEnvironment(environment)
        self.download_process.setWorkingDirectory(str(self.project_dir))
        self.download_process.setProgram(str(python_path))
        model_option = "--ocr-model" if is_ocr_model else "--model"
        arguments = [str(self.source_dir / "model_download_worker.py"), model_option, model_id]
        if installed:
            arguments.append("--update")
        self.download_process.setArguments(arguments)
        self.active_download_model = model_id
        self.active_download_is_update = installed
        self.download_cancel_requested = False
        self.model_page_seen = True
        operation = "업데이트" if installed else "다운로드"
        self._append_log(f"[모델] {ALL_MODEL_DETAILS[model_id]['title']} {operation}를 시작합니다.")
        try:
            save_settings(self._settings_data())
            self.settings_deleted = False
        except OSError as error:
            self._append_log(f"설정 저장 실패: {error}")
        self.download_process.start()
        self._refresh_model_cards()
        self._apply_runtime_state()

    def _cancel_model_download(self) -> None:
        if not self._download_is_alive():
            return
        self.download_cancel_requested = True
        self._append_log("[모델] 다운로드 취소를 요청했습니다.")
        self.download_process.terminate()
        QTimer.singleShot(3000, self._kill_download_if_running)

    def _kill_download_if_running(self) -> None:
        if self._download_is_alive():
            self.download_process.kill()

    def _read_download_output(self) -> None:
        data = bytes(self.download_process.readAllStandardOutput()).decode("utf-8", errors="replace")
        for line in data.replace("\r", "\n").splitlines():
            if line.strip():
                self._append_log(f"[모델] {line.strip()}")

    def _download_finished(self, exit_code: int, _exit_status: QProcess.ExitStatus) -> None:
        model_id = self.active_download_model
        canceled = self.download_cancel_requested
        was_update = self.active_download_is_update
        self.active_download_model = None
        self.active_download_is_update = False
        self.download_cancel_requested = False
        success = bool(model_id) and exit_code == 0 and self._model_is_installed(model_id)
        if success and model_id is not None:
            if model_id in MODEL_DETAILS:
                self._populate_models(model_id)
                self._refresh_summary()
            operation = "업데이트" if was_update else "다운로드"
            self._append_log(
                f"[모델] {ALL_MODEL_DETAILS[model_id]['title']} {operation}가 완료되었습니다."
            )
            QMessageBox.information(
                self,
                APP_NAME,
                f"{ALL_MODEL_DETAILS[model_id]['title']} 모델을 {'업데이트' if was_update else '설치'}했습니다.",
            )
        elif canceled:
            self._append_log("[모델] 다운로드가 취소되었습니다.")
        elif model_id is not None:
            self._append_log(f"[모델] 다운로드 실패 · 종료 코드 {exit_code}")
            self._error(
                "모델을 다운로드하지 못했습니다.",
                "네트워크 연결과 서버 활동 로그를 확인한 뒤 다시 시도하세요.",
            )
        self._refresh_model_cards()
        self._apply_runtime_state()

    def _download_error(self, error: QProcess.ProcessError) -> None:
        self._append_log(f"[모델] 프로세스 오류: {self.download_process.errorString()}")
        if error == QProcess.ProcessError.FailedToStart:
            self.active_download_model = None
            self.active_download_is_update = False
            self.download_cancel_requested = False
            self._refresh_model_cards()
            self._apply_runtime_state()

    def _load_form_values(self) -> None:
        source = self.settings.get("source", "일본어")
        target = self.settings.get("target", "한국어")
        self.source_combo.setCurrentText(source if source in LANGUAGES else "일본어")
        self.target_combo.setCurrentText(target if target in LANGUAGES else "한국어")
        selected_model = self.settings.get("model", DEFAULT_MODEL)
        self._populate_models(selected_model)
        if hasattr(self, "model_category_controls"):
            selector = self.model_category_controls["translation"]["selector"]
            index = selector.findData(selected_model)
            if index >= 0:
                selector.setCurrentIndex(index)
        self.output_edit.setText(
            self.settings.get("output_dir", str(self.project_dir / "output" / "live"))
        )
        self.translation_python_edit.setText(
            self.settings.get(
                "translation_python",
                str(self.project_dir / ".venv-translate" / "Scripts" / "python.exe"),
            )
        )
        self.port_spin.setValue(int(self.settings.get("port", 8765)))
        self.source_combo.currentTextChanged.connect(self._refresh_summary)
        self.target_combo.currentTextChanged.connect(self._refresh_summary)
        self.model_combo.currentIndexChanged.connect(self._refresh_summary)
        self.output_edit.textChanged.connect(self._refresh_summary)

    def _settings_data(self) -> dict:
        return {
            "source": self.source_combo.currentText(),
            "target": self.target_combo.currentText(),
            "model": self.model_combo.currentData() or DEFAULT_MODEL,
            "output_dir": self.output_edit.text().strip(),
            "translation_python": self.translation_python_edit.text().strip(),
            "port": self.port_spin.value(),
            "model_page_seen": self.model_page_seen,
            "sidebar_pinned": self.sidebar_pinned,
        }

    def _save_settings_from_form(self) -> None:
        try:
            self._validate_form(create_output=False)
            save_settings(self._settings_data())
            self.settings_deleted = False
        except OSError as error:
            self._error("설정을 저장하지 못했습니다.", str(error))
            return
        self._append_log("설정을 저장했습니다.")
        QMessageBox.information(self, APP_NAME, "설정을 저장했습니다.")

    def _refresh_summary(self, *_args) -> None:
        if not hasattr(self, "language_summary"):
            return
        self.language_summary.setText(
            f"{self.source_combo.currentText()} → {self.target_combo.currentText()}"
        )
        self.model_summary.setText(self.model_combo.currentText().split(" (")[0])
        output = self.output_edit.text().strip()
        self.output_summary.setText(Path(output).name or output or "선택되지 않음")

    def _swap_languages(self) -> None:
        source = self.source_combo.currentText()
        target = self.target_combo.currentText()
        self.source_combo.setCurrentText(target)
        self.target_combo.setCurrentText(source)

    def _choose_output(self) -> None:
        selected = QFileDialog.getExistingDirectory(
            self, "결과 저장 폴더", self.output_edit.text() or str(self.project_dir)
        )
        if selected:
            self.output_edit.setText(selected)

    def _choose_python(self) -> None:
        initial = Path(self.translation_python_edit.text() or self.project_dir)
        selected, _ = QFileDialog.getOpenFileName(
            self,
            "번역 Python 선택",
            str(initial.parent if initial.suffix else initial),
            "Python (python.exe);;Executable (*.exe)",
        )
        if selected:
            self.translation_python_edit.setText(selected)

    def _port_changed(self, _value: int) -> None:
        self.last_online = False
        self.last_health_port = None
        self.poll_server()

    def _validate_form(self, create_output: bool = True) -> tuple[Path, Path]:
        if self.source_combo.currentText() == self.target_combo.currentText():
            raise ValueError("원문과 번역 언어를 다르게 선택하세요.")
        translation_python = Path(self.translation_python_edit.text()).expanduser().resolve()
        if not translation_python.is_file():
            raise FileNotFoundError(f"번역 Python을 찾을 수 없습니다:\n{translation_python}")
        output_text = self.output_edit.text().strip()
        if not output_text:
            raise ValueError("결과 저장 폴더를 선택하세요.")
        output_dir = Path(output_text).expanduser().resolve()
        if create_output:
            output_dir.mkdir(parents=True, exist_ok=True)
        return translation_python, output_dir

    def _server_url(self, path: str) -> QUrl:
        return QUrl(f"http://127.0.0.1:{self.port_spin.value()}{path}")

    def poll_server(self) -> None:
        if self.health_reply is not None and self.health_reply.isRunning():
            return
        request = QNetworkRequest(self._server_url("/health"))
        request.setTransferTimeout(HEALTH_TIMEOUT_MS)
        reply = self.network.get(request)
        self.health_reply = reply
        port = self.port_spin.value()
        reply.finished.connect(lambda: self._health_finished(reply, port))

    def _health_finished(self, reply: QNetworkReply, port: int) -> None:
        status = reply.attribute(QNetworkRequest.Attribute.HttpStatusCodeAttribute)
        online = reply.error() == QNetworkReply.NetworkError.NoError and status == 200
        reply.deleteLater()
        if self.health_reply is reply:
            self.health_reply = None
        if port != self.port_spin.value():
            return
        self.last_online = online
        self.last_health_port = port
        self._apply_runtime_state()

    def _process_is_alive(self) -> bool:
        return self.process.state() != QProcess.ProcessState.NotRunning

    def _apply_runtime_state(self) -> None:
        process_alive = self._process_is_alive()
        download_alive = self._download_is_alive()
        if self.last_online:
            detail = (
                "확장 프로그램이 연결할 수 있습니다."
                if self.server_owned
                else "이 포트에서 외부 서버가 실행 중입니다."
            )
            self._set_server_state("online", "실행 중", detail)
        elif process_alive:
            self._set_server_state(
                "starting", "서버를 준비하고 있습니다", "모델을 처음 불러올 때는 시간이 걸릴 수 있습니다."
            )
        else:
            self._set_server_state(
                "offline", "서버가 중지되어 있습니다", "설정을 확인한 뒤 서버를 시작하세요."
            )

        self.start_button.setEnabled(not self.last_online and not process_alive and not download_alive)
        self.stop_button.setEnabled(self.server_owned and process_alive)
        settings_enabled = not self.last_online and not process_alive and not download_alive
        for widget in self.settings_controls:
            widget.setEnabled(settings_enabled)
        storage_enabled = (
            not self.last_online
            and not process_alive
            and not download_alive
            and not self._storage_workers
        )
        self.clear_cache_button.setEnabled(storage_enabled)
        self.delete_data_button.setEnabled(storage_enabled)
        self._refresh_model_cards()

    def _set_server_state(self, state: str, title: str, detail: str) -> None:
        labels = {"offline": "중지됨", "starting": "준비 중", "online": "실행 중"}
        self.status_badge.setText(labels[state])
        self.status_badge.setProperty("state", state)
        self.status_badge.style().unpolish(self.status_badge)
        self.status_badge.style().polish(self.status_badge)
        self.status_title.setText(title)
        self.status_detail.setText(detail)

    def start_server(self) -> None:
        if self._process_is_alive() or self._download_is_alive():
            return
        if self.last_online and self.last_health_port == self.port_spin.value():
            QMessageBox.information(self, APP_NAME, "해당 포트에서 서버가 이미 실행 중입니다.")
            return
        try:
            translation_python, output_dir = self._validate_form()
            ocr_python = self.project_dir / ".venv-ocr" / "Scripts" / "python.exe"
            if not ocr_python.is_file():
                raise FileNotFoundError(f"OCR Python을 찾을 수 없습니다:\n{ocr_python}")
        except (ValueError, OSError) as error:
            self._error("서버를 시작할 수 없습니다.", str(error))
            return

        selected_model = self.model_combo.currentData() or DEFAULT_MODEL
        if not model_is_cached(selected_model):
            self._select_page(2)
            QMessageBox.information(
                self,
                APP_NAME,
                "선택한 번역 모델이 아직 설치되지 않았습니다. 모델 관리에서 먼저 다운로드하세요.",
            )
            return

        self.control_token = secrets.token_urlsafe(24)
        command = build_server_command(
            ocr_python,
            self.source_dir / "local_server.py",
            output_dir,
            translation_python,
            LANGUAGES[self.source_combo.currentText()],
            LANGUAGES[self.target_combo.currentText()],
            selected_model,
            self.port_spin.value(),
            self.control_token,
        )
        try:
            save_settings(self._settings_data())
            self.settings_deleted = False
        except OSError as error:
            self._append_log(f"설정 저장 실패: {error}")

        environment = QProcessEnvironment.systemEnvironment()
        environment.insert("PYTHONUNBUFFERED", "1")
        environment.insert("PYTHONUTF8", "1")
        self.process.setProcessEnvironment(environment)
        self.process.setWorkingDirectory(str(self.project_dir))
        self.process.setProgram(command[0])
        self.process.setArguments(command[1:])
        self.server_owned = True
        self.last_online = False
        self._append_log("서버를 시작합니다…")
        self.process.start()
        self._apply_runtime_state()

    def stop_server(self) -> None:
        if not self.server_owned or not self._process_is_alive():
            return
        self._set_server_state("starting", "서버를 종료하고 있습니다", "진행 중인 작업을 안전하게 정리합니다.")
        self.stop_button.setEnabled(False)
        payload = json.dumps({"control_token": self.control_token}).encode("utf-8")
        request = QNetworkRequest(self._server_url("/shutdown"))
        request.setHeader(QNetworkRequest.KnownHeaders.ContentTypeHeader, "application/json")
        request.setTransferTimeout(3000)
        self.shutdown_reply = self.network.post(request, QByteArray(payload))
        self.shutdown_reply.finished.connect(self._shutdown_request_finished)
        QTimer.singleShot(10_000, self._terminate_if_running)

    def _shutdown_request_finished(self) -> None:
        if self.shutdown_reply is not None:
            self.shutdown_reply.deleteLater()
            self.shutdown_reply = None

    def _terminate_if_running(self) -> None:
        if self._process_is_alive() and self.server_owned:
            self._append_log("정상 종료 제한 시간을 초과해 프로세스를 종료합니다.")
            self.process.terminate()
            QTimer.singleShot(5000, self._kill_if_running)

    def _kill_if_running(self) -> None:
        if self._process_is_alive() and self.server_owned:
            self.process.kill()

    def _read_process_output(self) -> None:
        data = bytes(self.process.readAllStandardOutput()).decode("utf-8", errors="replace")
        for line in data.splitlines():
            self._append_log(line)

    def _process_state_changed(self, _state: QProcess.ProcessState) -> None:
        self._apply_runtime_state()

    def _process_finished(self, exit_code: int, _exit_status: QProcess.ExitStatus) -> None:
        if self.server_owned:
            self._append_log(f"서버 프로세스가 종료되었습니다. 코드: {exit_code}")
        self.server_owned = False
        self.control_token = None
        self.last_online = False
        self._apply_runtime_state()
        if self.closing_after_stop:
            self.closing_after_stop = False
            QApplication.instance().quit()

    def _process_error(self, _error: QProcess.ProcessError) -> None:
        if self.process.errorString():
            self._append_log(f"서버 프로세스 오류: {self.process.errorString()}")

    def _append_log(self, text: str) -> None:
        if text:
            self.log_text.appendPlainText(text)
            scrollbar = self.log_text.verticalScrollBar()
            scrollbar.setValue(scrollbar.maximum())

    def clear_logs(self) -> None:
        self.log_text.clear()

    def open_extension(self) -> None:
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(self.project_dir / "extension")))

    def _ensure_storage_available(self) -> bool:
        if self.last_online or self._process_is_alive() or self._download_is_alive():
            QMessageBox.warning(
                self,
                APP_NAME,
                "데이터를 정리하려면 서버와 모델 다운로드를 먼저 중지하세요.",
            )
            return False
        return True

    def clear_cache(self) -> None:
        if not self._ensure_storage_available():
            return
        try:
            target = validate_delete_target(Path(self.output_edit.text()), self.project_dir)
        except (ValueError, OSError) as error:
            self._error("캐시 경로를 확인할 수 없습니다.", str(error))
            return
        answer = QMessageBox.question(
            self,
            APP_NAME,
            f"다음 폴더의 OCR·번역 결과를 모두 지울까요?\n\n{target}\n\n모델 파일은 유지됩니다.",
        )
        if answer != QMessageBox.StandardButton.Yes:
            return

        self._run_storage_task(
            lambda: clear_directory_contents(target, self.project_dir),
            lambda removed: self._cache_deleted(target, int(removed)),
            "캐시를 지우지 못했습니다.",
        )

    def _cache_deleted(self, target: Path, removed: int) -> None:
        self._append_log(f"캐시 정리 완료: {target} ({removed}개 항목)")
        QMessageBox.information(self, APP_NAME, "캐시를 지웠습니다. 모델 파일은 유지되었습니다.")

    def delete_all_data(self) -> None:
        if not self._ensure_storage_available():
            return
        try:
            output_dir = validate_delete_target(Path(self.output_edit.text()), self.project_dir)
            model_root = huggingface_cache_root().expanduser().resolve()
            ocr_model_root = paddlex_model_cache_root().expanduser().resolve()
        except (ValueError, OSError) as error:
            self._error("삭제 경로를 확인할 수 없습니다.", str(error))
            return
        answer = QMessageBox.warning(
            self,
            APP_NAME,
            "다음 데이터를 모두 삭제할까요?\n\n"
            f"결과: {output_dir}\n"
            f"번역 모델: {model_root}\n"
            f"OCR 모델: {ocr_model_root}\n"
            f"앱 설정: {settings_path()}\n\n"
            "모델을 다시 사용하려면 재다운로드해야 합니다.",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.Cancel,
            QMessageBox.StandardButton.Cancel,
        )
        if answer != QMessageBox.StandardButton.Yes:
            return

        def operation() -> tuple[int, list[Path], list[Path]]:
            removed_cache = clear_directory_contents(output_dir, self.project_dir)
            removed_models = delete_supported_model_data(model_root)
            removed_ocr_models = delete_supported_ocr_model_data(ocr_model_root)
            config_path = settings_path()
            if config_path.is_file() or config_path.is_symlink():
                config_path.unlink()
            return removed_cache, removed_models, removed_ocr_models

        self._run_storage_task(operation, self._all_data_deleted, "모든 데이터를 삭제하지 못했습니다.")

    def _all_data_deleted(self, result: object) -> None:
        removed_cache, removed_models, removed_ocr_models = result
        self.source_combo.setCurrentText("일본어")
        self.target_combo.setCurrentText("한국어")
        self._populate_models(DEFAULT_MODEL)
        self.output_edit.setText(str(self.project_dir / "output" / "live"))
        self.translation_python_edit.setText(
            str(self.project_dir / ".venv-translate" / "Scripts" / "python.exe")
        )
        self.port_spin.setValue(8765)
        self.model_page_seen = False
        self.sidebar_pinned = False
        self._set_sidebar_expanded(False)
        self.settings_deleted = True
        self._refresh_model_cards()
        self._select_page(2)
        self._append_log(
            "전체 데이터 삭제 완료: "
            f"결과 {removed_cache}개, 번역 모델 {len(removed_models)}개, "
            f"OCR 모델 {len(removed_ocr_models)}개"
        )
        QMessageBox.information(
            self,
            APP_NAME,
            "결과, 앱 설정과 설치된 번역·OCR 모델을 삭제했습니다.",
        )

    def _run_storage_task(
        self,
        operation: Callable[[], object],
        on_success: Callable[[object], None],
        error_title: str,
    ) -> None:
        worker = StorageWorker(operation)
        self._storage_workers.add(worker)

        def finished(result: object) -> None:
            self._storage_workers.discard(worker)
            self._apply_runtime_state()
            on_success(result)

        def failed(message: str) -> None:
            self._storage_workers.discard(worker)
            self._apply_runtime_state()
            self._error(error_title, message)

        worker.signals.succeeded.connect(finished)
        worker.signals.failed.connect(failed)
        self._apply_runtime_state()
        self.thread_pool.start(worker)

    def _error(self, title: str, details: str) -> None:
        message = QMessageBox(self)
        message.setIcon(QMessageBox.Icon.Critical)
        message.setWindowTitle(APP_NAME)
        message.setText(title)
        message.setInformativeText(details)
        message.exec()

    def closeEvent(self, event: QCloseEvent) -> None:
        if self._download_is_alive():
            answer = QMessageBox.question(self, APP_NAME, "모델 다운로드를 취소하고 앱을 닫을까요?")
            if answer != QMessageBox.StandardButton.Yes:
                event.ignore()
                return
            self.download_cancel_requested = True
            self.download_process.kill()
            self.download_process.waitForFinished(1500)
        if self.server_owned and self._process_is_alive():
            answer = QMessageBox.question(self, APP_NAME, "서버를 종료하고 앱을 닫을까요?")
            if answer != QMessageBox.StandardButton.Yes:
                event.ignore()
                return
            event.ignore()
            self.closing_after_stop = True
            self.stop_server()
            return
        if not self.settings_deleted:
            try:
                save_settings(self._settings_data())
            except OSError:
                pass
        event.accept()


def main() -> None:
    app = QApplication(sys.argv)
    app.setApplicationName(APP_NAME)
    app.setOrganizationName("Local Video Translator")
    app.setStyle(QStyleFactory.create("Fusion"))
    app.setFont(QFont("Segoe UI Variable Text", 10))
    app.setStyleSheet(build_stylesheet(prefers_dark_mode()))
    window = DesktopWindow()
    window.show()
    raise SystemExit(app.exec())


if __name__ == "__main__":
    main()
