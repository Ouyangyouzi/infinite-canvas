import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, ChevronDown } from "lucide-react";
import { Slider } from "radix-ui";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@infinite-canvas/plugin-sdk/ui/tooltip";

import { type CanvasTheme } from "@workbench/lib/canvas-theme";
import { FadeContent, OptionHighlightGroup, OptionHighlightItem } from "@workbench/components/ui/react-bits";
import { normalizeGenerationOptions, visibleOptions } from "@workbench/lib/generation-options";
import { clampVideoSeconds, computeVideoSize, inferVideoRatio, parseAspectRatio, parseVideoResolution, readVideoDimensions, VIDEO_SECONDS_MAX, VIDEO_SECONDS_MIN, videoRatioOptions, videoSecondsMinimumForScript } from "@workbench/lib/media-size";
import { findGroupModel, type AiConfig } from "@workbench/stores/use-config-store";

const videoSizePresetOptions = [
    { value: "640x352", label: "640 × 352 · 360p · 16:9" },
    { value: "896x512", label: "896 × 512 · 16:9" },
    { value: "960x544", label: "960 × 544 · 540p · 16:9" },
    { value: "1280x704", label: "1280 × 704 · 720p · 16:9" },
    { value: "1280x736", label: "1280 × 736 · 720p · 16:9 · H3 推荐" },
    { value: "1536x864", label: "1536 × 864 · 864p · 16:9" },
    { value: "1920x1088", label: "1920 × 1088 · 1080p · 16:9" },
    { value: "352x640", label: "352 × 640 · 360p · 9:16" },
    { value: "480x864", label: "480 × 864 · 540p · 9:16" },
    { value: "736x1280", label: "736 × 1280 · 720p · 9:16" },
    { value: "1088x1920", label: "1088 × 1920 · 1080p · 9:16" },
    { value: "768x768", label: "768 × 768 · 1:1" },
    { value: "1024x1024", label: "1024 × 1024 · 1:1" },
    { value: "768x576", label: "768 × 576 · 4:3" },
    { value: "1024x768", label: "1024 × 768 · 4:3" },
    { value: "576x768", label: "576 × 768 · 3:4" },
    { value: "768x1024", label: "768 × 1024 · 3:4" },
    { value: "1280x544", label: "1280 × 544 · 21:9" },
    { value: "1536x640", label: "1536 × 640 · 2.4:1" },
    { value: "1280x640", label: "1280 × 640 · 2:1" },
];

const videoModeOptions = [
    { value: "text", label: "文生视频" },
    { value: "frames", label: "首尾帧模式" },
    { value: "reference", label: "全能参考模式" },
];
const videoPassOptions = [
    { value: "first", label: "一采" },
    { value: "second", label: "二采放大" },
    { value: "pika42", label: "Pika 4+2 原生放大" },
];
const videoPassDescriptions: Record<string, string> = {
    first: "Pika 6 步直接生成，速度最快。",
    second: "二采放大：Pika 6 步一采 → 3D Latent Upscale 放大 AV Latent → TaoMate 3 步、denoise 0.2 细化画面，并保留一采音轨。",
    pika42: "Pika 4+2 原生放大：官方 MieTelaNativeUpscaleSettings，M+N=4+2、scale=2；同一 Pika 模型和 LoRA，低分辨率 4 步后放大，再高分辨率 2 步。",
};
const videoContinuationOptions = [
    { value: "auto", label: "自动" },
    { value: "audio_video", label: "音画续接" },
    { value: "video_only", label: "仅续画面" },
    { value: "audio_only", label: "仅续声音" },
];
const videoContinuationDescriptions: Record<string, string> = {
    auto: "自动模式：有上一段视频时优先使用 audio_video（音画一起续，默认 39 帧重叠约 1.625 秒）；没有上一段时自动使用普通生成。",
    audio_video: "音画续接：画面和声音一起续，最适合大部分长视频、对话、音乐和环境音连续场景。",
    video_only: "仅续画面：只延续动作和镜头，声音重新生成；适合画面连续但不需要保留原声的场景。",
    audio_only: "仅续声音：保留声音历史，画面重新生成；适合配音、音乐连续但画面换场景。",
};
const resolutionOptions = [
    { value: "480", label: "480p" },
    { value: "720", label: "720p" },
    { value: "1080", label: "1080p" },
];

export const videoResolutionOptions = resolutionOptions.map((item) => ({ value: item.value, label: item.label }));
export const videoSizeOptions = videoRatioOptions.map((item) => ({ value: item.value, label: item.value === "auto" ? "自动" : item.value }));
export const videoSecondsRange = { min: VIDEO_SECONDS_MIN, max: VIDEO_SECONDS_MAX };

type VideoSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: "vquality" | "videoSize" | "videoSeconds" | "videoGenerateAudio" | "videoWatermark" | "videoMode" | "videoPass" | "videoContinuation", value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
};

export function VideoSettingsPanel({ config, onConfigChange, theme, showTitle = true, className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5" }: VideoSettingsPanelProps) {
    const videoMode = normalizeVideoModeValue(config.videoMode);
    const videoPass = config.videoPass === "second" || config.videoPass === "pika42" ? config.videoPass : "first";
    const videoContinuation = config.videoContinuation || "auto";
    const selectedModel = [config.model, config.videoModel]
        .map((model) => findGroupModel(config, model)?.model)
        .find((model) => model?.capability === "video");
    const minimumSeconds = videoSecondsMinimumForScript(selectedModel?.scriptId);
    const seconds = Number(clampVideoSeconds(config.videoSeconds || "6", minimumSeconds));
    const showVideoPass = selectedModel?.scriptId === "tela-h3:video";
    const resolution = parseVideoResolution(config.vquality);
    const selectedRatio = inferVideoRatio(config.videoSize || "auto");
    const dimensions = readVideoDimensions(config.videoSize || "auto", resolution, selectedRatio);
    const options = normalizeGenerationOptions(config.generationOptions);
    const resolutionList = visibleOptions(options.videoResolution.filter((option) => option.enabled), resolution);
    const ratioEntries = options.videoRatio.map((option) => ({ ...option, ...(parseAspectRatio(option.value) ?? { width: 0, height: 0 }) }));
    const ratioList = visibleOptions(ratioEntries.filter((option) => option.enabled), selectedRatio)
        .map((option) => ({ ...option, ...(parseAspectRatio(option.value) ?? { width: 0, height: 0 }) }));
    const applySize = (nextResolution: string, ratio: string) => {
        onConfigChange("vquality", nextResolution);
        onConfigChange("videoSize", computeVideoSize(nextResolution, ratio));
    };
    const selectResolution = (nextResolution: string) => {
        if (selectedRatio === "auto") onConfigChange("vquality", nextResolution);
        else applySize(nextResolution, selectedRatio);
    };

    return (
        <FadeContent y={4} duration={0.18} className={className} style={{ color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
            {showTitle ? <div className="text-lg font-semibold">视频设置</div> : null}
            <SettingGroup title="清晰度" color={theme.node.muted}>
                <OptionHighlightGroup className="grid grid-cols-4 gap-1">
                    {resolutionList.map((item) => (
                        <OptionPill key={item.value} value={item.value} selected={resolution === item.value} onClick={() => selectResolution(item.value)}>
                            {item.label}
                        </OptionPill>
                    ))}
                    <ResolutionInput value={resolution} theme={theme} onChange={selectResolution} />
                </OptionHighlightGroup>
            </SettingGroup>
            <SettingGroup title="尺寸" color={theme.node.muted}>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5">
                    <DimensionInput prefix="W" value={dimensions.width} theme={theme} onChange={(value) => updateDimension("width", value, dimensions, onConfigChange)} />
                    <ArrowLeftRight className="size-4 opacity-45" aria-hidden="true" />
                    <DimensionInput prefix="H" value={dimensions.height} theme={theme} onChange={(value) => updateDimension("height", value, dimensions, onConfigChange)} />
                </div>
                <VideoSizeSelect
                    value={`${dimensions.width}x${dimensions.height}`}
                    theme={theme}
                    onChange={(value) => {
                        const height = Number(value.split("x")[1]) || 720;
                        const nextResolution = height <= 480 ? "480" : height <= 736 ? "720" : "1080";
                        onConfigChange("vquality", nextResolution);
                        onConfigChange("videoSize", value);
                    }}
                />
            </SettingGroup>
            <SettingGroup title="比例" color={theme.node.muted}>
                <OptionHighlightGroup className="grid grid-cols-4 gap-1">
                    {ratioList.map((item) => (
                        <OptionHighlightItem
                            key={item.value}
                            value={item.value}
                            selected={selectedRatio === item.value}
                            className="h-[64px]"
                            onClick={() => applySize(resolution, item.value)}
                        >
                            <span className="flex flex-col items-center justify-center gap-1.5">
                                <SizePreview width={item.width} height={item.height} />
                                <span className="text-xs">{item.value === "auto" ? "自动" : item.value}</span>
                            </span>
                        </OptionHighlightItem>
                    ))}
                </OptionHighlightGroup>
            </SettingGroup>
            <SettingGroup title="秒数" color={theme.node.muted}>
                <div className="flex items-center gap-3" onMouseDown={(event) => event.stopPropagation()}>
                    <DurationSlider seconds={seconds} minimum={minimumSeconds} theme={theme} onChange={(value) => onConfigChange("videoSeconds", String(value))} />
                    <SecondsInput value={seconds} minimum={minimumSeconds} theme={theme} onCommit={(value) => onConfigChange("videoSeconds", String(value))} />
                    <span className="shrink-0 text-sm" style={{ color: theme.node.muted }}>s</span>
                </div>
            </SettingGroup>
            {showVideoPass ? (
                <SettingGroup title="采样" color={theme.node.muted}>
                    <OptionHighlightGroup className="grid grid-cols-2 gap-1">
                        {videoPassOptions.map((item) => (
                            <OptionPill key={item.value} value={item.value} selected={videoPass === item.value} onClick={() => onConfigChange("videoPass", item.value)} title={videoPassDescriptions[item.value]} className={item.value === "pika42" ? "col-span-2" : undefined}>
                                <span className="truncate">{item.label}</span>
                            </OptionPill>
                        ))}
                    </OptionHighlightGroup>
                    <p className="line-clamp-3 text-[11px] leading-4 opacity-70" style={{ color: theme.node.muted }}>
                        {videoPassDescriptions[videoPass]}
                    </p>
                </SettingGroup>
            ) : null}
            {showVideoPass ? (
                <SettingGroup title="续接" color={theme.node.muted}>
                    <OptionHighlightGroup className="grid grid-cols-2 gap-1">
                        {videoContinuationOptions.map((item) => (
                            <OptionPill key={item.value} value={item.value} selected={videoContinuation === item.value} onClick={() => onConfigChange("videoContinuation", item.value)} title={videoContinuationDescriptions[item.value]}>
                                <span className="truncate">{item.label}</span>
                            </OptionPill>
                        ))}
                    </OptionHighlightGroup>
                    <div className="max-h-24 overflow-y-auto pr-1 text-[11px] leading-4 opacity-70" style={{ color: theme.node.muted }}>
                        {videoContinuationDescriptions[videoContinuation]}
                    </div>
                </SettingGroup>
            ) : null}
            <SettingGroup title="模式" color={theme.node.muted}>
                <OptionHighlightGroup className="grid grid-cols-2 gap-1">
                    {videoModeOptions.map((item) => (
                        <OptionPill key={item.value} value={item.value} selected={videoMode === item.value} onClick={() => onConfigChange("videoMode", item.value)}>
                            {item.label}
                        </OptionPill>
                    ))}
                </OptionHighlightGroup>
            </SettingGroup>
        </FadeContent>
    );
}

export function videoResolutionLabel(value: string) {
    return `${parseVideoResolution(value)}p`;
}

export function videoSizeLabel(value: string) {
    const ratio = inferVideoRatio(value);
    return ratio === "auto" ? "自适应" : ratio;
}

export function videoSecondsLabel(value: string) {
    if (String(value).trim() === "-1") return "智能";
    return `${value || "6"}s`;
}

export function videoModeLabel(value: string) {
    return ({ "text": "文生视频", "frames": "首尾帧模式", "reference": "全能参考模式" } as Record<string, string>)[normalizeVideoModeValue(value)];
}

export function normalizeVideoModeValue(value: string | undefined) {
    if (value === "text" || value === "frames" || value === "reference") return value;
    return "text";
}

export function normalizeVideoSizeValue(value: string, resolution = "720") {
    if (value === "auto") return "auto";
    if (/^\d+x\d+$/.test(value || "")) return value;
    const ratio = inferVideoRatio(value);
    return ratio === "auto" ? "auto" : computeVideoSize(resolution, ratio);
}

export function normalizeVideoResolutionValue(value: string) {
    return parseVideoResolution(value);
}

function updateDimension(key: "width" | "height", value: number | null, dimensions: { width: number; height: number }, onConfigChange: VideoSettingsPanelProps["onConfigChange"]) {
    const next = Math.max(32, Math.round((value || dimensions[key] || 720) / 32) * 32);
    const width = key === "width" ? next : dimensions.width;
    const height = key === "height" ? next : dimensions.height;
    onConfigChange("videoSize", `${width}x${height}`);
}

function OptionPill({ value, selected, disabled = false, onClick, children, title, className }: { value: string; selected: boolean; disabled?: boolean; onClick: () => void; children: ReactNode; title?: string; className?: string }) {
    return (
        <OptionHighlightItem value={value} selected={selected} disabled={disabled} className={["h-9 px-2", className].filter(Boolean).join(" ")} onClick={onClick}>
            {title ? <span title={title} className="inline-flex max-w-full items-center justify-center">{children}</span> : children}
        </OptionHighlightItem>
    );
}

function SettingGroup({ title, color, children }: { title: string; color: string; children: ReactNode }) {
    return (
        <div className="space-y-2.5">
            <div className="text-xs font-medium" style={{ color }}>
                {title}
            </div>
            {children}
        </div>
    );
}

function ResolutionInput({ value, theme, onChange }: { value: string; theme: CanvasTheme; onChange: (value: string) => void }) {
    return (
        <label className="flex h-9 overflow-hidden rounded-[8px] border border-transparent bg-foreground/[0.04] text-sm transition-colors duration-150 focus-within:border-foreground/25" style={{ color: theme.node.text }}>
            <input type="number" min={1} className="min-w-0 flex-1 bg-transparent pl-2 pr-0.5 text-center tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={value} onChange={(event) => onChange(event.target.value)} onMouseDown={(event) => event.stopPropagation()} />
            <span className="grid w-5 shrink-0 place-items-center pr-1.5" style={{ color: theme.node.muted }}>
                p
            </span>
        </label>
    );
}

function VideoSizeSelect({ value, theme, onChange }: { value: string; theme: CanvasTheme; onChange: (value: string) => void }) {
    const buttonRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [rect, setRect] = useState<DOMRect | null>(null);
    const selected = videoSizePresetOptions.find((option) => option.value === value);

    useEffect(() => {
        if (!open) return;
        const sync = () => setRect(buttonRef.current?.getBoundingClientRect() || null);
        const close = (event: PointerEvent) => {
            const target = event.target as Node;
            if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
            setOpen(false);
        };
        sync();
        window.addEventListener("resize", sync);
        window.addEventListener("scroll", sync, true);
        window.addEventListener("pointerdown", close, true);
        return () => {
            window.removeEventListener("resize", sync);
            window.removeEventListener("scroll", sync, true);
            window.removeEventListener("pointerdown", close, true);
        };
    }, [open]);

    const menu = open && rect ? createPortal(
        <div
            ref={menuRef}
            data-canvas-no-zoom
            data-canvas-shortcuts-ignore
            data-video-settings-portal
            className="fixed z-[1300] overflow-hidden rounded-xl border shadow-xl"
            style={{ left: rect.left, top: rect.bottom + 6, width: rect.width, maxHeight: "min(60vh, 420px)", overflowY: "auto", background: "#f8fafc", borderColor: "#cbd5e1" }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
        >
            {videoSizePresetOptions.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    className={`block w-full px-3 py-2 text-left text-xs transition ${option.value === value ? "bg-slate-200 font-medium" : "hover:bg-slate-100"}`}
                    style={{ color: "#111827" }}
                    onClick={() => {
                        onChange(option.value);
                        setOpen(false);
                    }}
                >
                    {option.label}
                </button>
            ))}
        </div>,
        document.body,
    ) : null;

    return <>
        <button
            ref={buttonRef}
            type="button"
            aria-label="尺寸预设"
            aria-expanded={open}
            className="flex h-9 w-full items-center justify-between rounded-xl border px-3 text-xs"
            style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
                event.stopPropagation();
                setRect(buttonRef.current?.getBoundingClientRect() || null);
                setOpen((current) => !current);
            }}
        >
            <span className="truncate">{selected?.label || `自定义 ${value}`}</span>
            <ChevronDown className="ml-2 size-3.5 shrink-0" />
        </button>
        {menu}
    </>;
}

function DimensionInput({ prefix, value, theme, onChange }: { prefix: string; value: number; theme: CanvasTheme; onChange: (value: number | null) => void }) {
    const [draft, setDraft] = useState(String(value || ""));
    useEffect(() => setDraft(String(value || "")), [value]);
    const commit = () => {
        const next = Number(draft);
        if (!Number.isFinite(next) || next <= 0) {
            setDraft(String(value || ""));
            return;
        }
        onChange(next);
    };
    return (
        <label className="flex h-9 overflow-hidden rounded-xl text-sm" style={{ background: theme.node.fill, color: theme.node.text }}>
            <span className="grid w-9 place-items-center" style={{ color: theme.node.muted }}>{prefix}</span>
            <input
                type="number"
                min={32}
                step={32}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => { if (event.key === "Enter") { event.currentTarget.blur(); } }}
                onMouseDown={(event) => event.stopPropagation()}
                className="min-w-0 flex-1 bg-transparent px-2 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
        </label>
    );
}

function DurationSlider({ seconds, minimum, theme, onChange }: { seconds: number; minimum: number; theme: CanvasTheme; onChange: (value: number) => void }) {
    const [tipOpen, setTipOpen] = useState(false);
    const [tipInteraction, setTipInteraction] = useState<"keyboard" | "drag" | null>(null);
    const drag = useRef<{ pointerId: number; seconds: number; x: number } | null>(null);
    const span = VIDEO_SECONDS_MAX - minimum;
    // MouseEvent 使用整数页面坐标，触摸使用实际触点坐标。
    const pointerX = (event: PointerEvent) => event.pointerType === "mouse" ? Math.floor(event.pageX) : event.pageX;

    function moveThumb(event: PointerEvent<HTMLSpanElement>) {
        const start = drag.current;
        if (!start || event.pointerId !== start.pointerId) return;
        event.preventDefault();
        const delta = (pointerX(event) - start.x) / event.currentTarget.getBoundingClientRect().width * span;
        const value = Math.max(minimum, Math.min(VIDEO_SECONDS_MAX, start.seconds + delta));
        // 等距时沿用原滑块的取整顺序：端点、按下时的值、最近的整秒。
        const next = [minimum, VIDEO_SECONDS_MAX, start.seconds, Math.round(value)].reduce((best, candidate) =>
            Math.abs(candidate - value) < Math.abs(best - value) ? candidate : best);
        if (next !== seconds) onChange(next);
    }

    function handleKey(event: KeyboardEvent<HTMLSpanElement>) {
        let delta: number;
        switch (event.key) {
            case "Home": case "End": setTipInteraction("keyboard"); return;
            case "PageUp": delta = 2; break;
            case "PageDown": delta = -2; break;
            case "ArrowUp": case "ArrowRight": delta = 1; break;
            case "ArrowDown": case "ArrowLeft": delta = -1; break;
            default: return;
        }
        setTipInteraction("keyboard");
        if (event.key.startsWith("Arrow") && !event.shiftKey) return;
        // 翻页两秒，Shift+方向键一秒，普通方向键和端点仍由 Radix 处理。
        event.preventDefault();
        const next = Number(clampVideoSeconds(String(seconds + delta), minimum));
        if (next !== seconds) onChange(next);
    }

    return <TooltipProvider>
        <Slider.Root className="group relative mx-[5px] my-[11px] flex h-3 min-w-0 flex-1 touch-none items-center py-1 select-none"
            style={{ "--duration-active": theme.node.activeStroke, "--duration-handle": theme.toolbar.panel, color: theme.node.text } as CSSProperties}
            min={minimum} max={VIDEO_SECONDS_MAX} step={1} value={[seconds]} onValueChange={([value]) => onChange(value)}
            onKeyDown={handleKey} onPointerMove={moveThumb}
            onPointerDown={(event) => { if (event.button === 0) setTipInteraction("drag"); else event.preventDefault(); }}
            onLostPointerCapture={() => { drag.current = null; setTipInteraction(null); }}>
            <Slider.Track className="relative h-1 w-full rounded-full" style={{ background: theme.node.stroke }}>
                <Slider.Range className="absolute h-full rounded-full bg-(--duration-active) group-hover:bg-[light-dark(#1a1a1a,var(--duration-active))]" />
            </Slider.Track>
            <Tooltip open={tipOpen || tipInteraction !== null} onOpenChange={setTipOpen}>
                <TooltipTrigger asChild>
                    <Slider.Thumb aria-label="视频秒数" aria-valuetext={`${seconds} 秒`}
                        style={{ translate: `${(seconds - minimum) / span * 100 - 50}%` }}
                        onPointerDown={(event) => { if (event.button === 0) drag.current = { pointerId: event.pointerId, seconds, x: pointerX(event) }; }}
                        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setTipInteraction("keyboard"); }} onBlur={() => setTipInteraction(null)}
                        className="relative block size-2.5 cursor-pointer rounded-full outline-none before:absolute before:-inset-0.5 after:absolute after:inset-0 after:rounded-full after:bg-(--duration-handle) after:shadow-[0_0_0_2px_currentColor] hover:after:scale-120 focus:after:scale-120 hover:after:outline-5 focus:after:outline-5 after:outline-current/20" />
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6} onEscapeKeyDown={() => setTipInteraction(null)} style={{ color: `light-dark(${theme.node.panel}, white)` }}
                    className="pointer-events-none z-[1300] rounded-md bg-[light-dark(rgb(0_0_0_/_85%),#424242)] px-2 py-1.5 text-sm leading-5 shadow-lg [&_svg]:bg-[light-dark(rgb(0_0_0_/_85%),#424242)] [&_svg]:fill-[light-dark(rgb(0_0_0_/_85%),#424242)]">{seconds}</TooltipContent>
            </Tooltip>
        </Slider.Root>
    </TooltipProvider>;
}

function SecondsInput({ value, minimum, theme, onCommit }: { value: number; minimum: number; theme: CanvasTheme; onCommit: (value: number) => void }) {
    const [draft, setDraft] = useState(String(value));
    const focused = useRef(false);
    useEffect(() => {
        if (!focused.current) setDraft(String(value));
    }, [value]);
    const commit = (raw: string) => {
        const next = raw.trim() === "" ? value : Number(clampVideoSeconds(raw, minimum));
        setDraft(String(next));
        onCommit(next);
    };

    return (
        <label className="flex h-9 w-[68px] shrink-0 overflow-hidden rounded-xl text-sm" style={{ background: theme.node.fill, color: theme.node.text }}>
            <input
                type="number"
                min={minimum}
                max={VIDEO_SECONDS_MAX}
                className="min-w-0 flex-1 bg-transparent px-2 text-center outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                value={draft}
                onFocus={() => { focused.current = true; }}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={(event) => {
                    focused.current = false;
                    commit(event.currentTarget.value);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function SizePreview({ width, height }: { width: number; height: number }) {
    if (!width || !height) return null;
    const longSide = Math.max(width, height);
    const previewWidth = Math.max(10, Math.round((width / longSide) * 22));
    const previewHeight = Math.max(10, Math.round((height / longSide) * 22));
    return <span className="rounded-[3px] border-[1.75px] border-current" style={{ width: previewWidth, height: previewHeight }} />;
}
