"""Pilot-owned form definitions. No third-party worker is loaded."""

from typing import Literal

from pydantic import Field, ValidationError

from models import Kind, Model, PluginSchema
from primitives import Problem


class Clean(Model):
    pass


class ComfyUI(Model):
    precision: Literal["auto", "fp16", "bf16"] = Field(
        "auto",
        title="计算精度",
        description="默认自动匹配当前 GPU 支持的最佳精度",
        json_schema_extra={
            "x-enum-labels": {
                "auto": "自动选择 (auto)",
                "fp16": "半精度 (fp16)",
                "bf16": "BF16 (bf16)",
            }
        },
    )
    low_vram: bool = Field(
        False,
        title="低显存模式",
        description="降低显存占用，适合中低显存实例",
    )


class MiniMax(Model):
    preset: Literal[
        "minimax-h3-studio",
        "minimax-h3-storyboard",
        "minimax-h3-hero-full",
        "minimax-h3-turbo",
    ] = Field(
        "minimax-h3-studio",
        title="生成预设",
        description="选择视频生成质量与速度平衡方案",
        json_schema_extra={
            "x-enum-labels": {
                "minimax-h3-studio": "工作室标准 (Studio)",
                "minimax-h3-storyboard": "分镜预览 (Storyboard)",
                "minimax-h3-hero-full": "高质量全尺寸 (Hero Full)",
                "minimax-h3-turbo": "快速生成 (Turbo)",
            }
        },
    )


class Llama(Model):
    model_file: str = Field(
        min_length=6,
        max_length=160,
        pattern=r"^[A-Za-z0-9_][A-Za-z0-9._-]*\.gguf$",
        title="GGUF 模型文件名",
        description="仅填写实例模型目录内的文件名，须以 .gguf 结尾",
        json_schema_extra={
            "x-placeholder": "例如：Qwen2.5-7B-Instruct-Q4_K_M.gguf",
            "x-pattern-hint": "须以字母、数字或下划线开头，仅含字母、数字、点、短横线或下划线，并以 .gguf 结尾",
        },
    )
    context_size: int = Field(
        4096,
        ge=512,
        le=131072,
        title="上下文长度",
        description="单次推理支持的最大上下文窗口大小",
        json_schema_extra={
            "x-unit": "tokens",
            "x-placeholder": "例如：4096",
        },
    )
    gpu_layers: int = Field(
        99,
        ge=0,
        le=999,
        title="GPU 加速层数",
        description="卸载到 GPU 的模型层数，99 通常表示尽可能全量卸载",
        json_schema_extra={
            "x-unit": "层",
            "x-placeholder": "例如：99",
        },
    )


class Jupyter(Model):
    interface: Literal["lab", "notebook"] = Field(
        "lab",
        title="界面模式",
        description="选择默认启动的 Jupyter 交互界面",
        json_schema_extra={
            "x-enum-labels": {
                "lab": "JupyterLab（现代工作台）",
                "notebook": "Classic Notebook（经典笔记本）",
            }
        },
    )
    idle_minutes: int = Field(
        30,
        ge=1,
        le=120,
        title="空闲超时",
        description="内核连续空闲超过该时长后将自动清理或休眠",
        json_schema_extra={
            "x-unit": "分钟",
            "x-placeholder": "例如：30",
        },
    )


FORMS = {
    Kind.CLEAN: Clean,
    Kind.COMFYUI: ComfyUI,
    Kind.MINIMAX_H3: MiniMax,
    Kind.LLAMA_CPP: Llama,
    Kind.JUPYTER: Jupyter,
}


SIMULATED = {Kind.CLEAN, Kind.COMFYUI, Kind.LLAMA_CPP, Kind.JUPYTER}


def catalog(mode, kind=None, *, allow_allocate=False):
    return [
        PluginSchema(
            kind=k,
            source="pilot",
            deployable=(mode == "mock" or (mode == "colab" and allow_allocate))
            and k in SIMULATED,
            can_save=mode in {"mock", "colab"},
            parameters_schema=model.model_json_schema(),
            needs=["hf_token"] if k == Kind.MINIMAX_H3 else [],
        )
        for k, model in FORMS.items()
        if kind is None or k == kind
    ]


def validate_form(data):
    if data.plugin or data.kind not in FORMS:
        raise Problem("plugin_untrusted", 403)
    if not data.name.strip():
        raise Problem("invalid_request", 422)
    try:
        data.parameters = (
            FORMS[data.kind].model_validate(data.parameters, strict=True).model_dump()
        )
    except ValidationError:
        raise Problem("invalid_request", 422) from None
