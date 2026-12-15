import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Brush, Eraser, Square } from "lucide-react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";

import type { CanvasTheme } from "@workbench/lib/canvas-theme";

type EditTool = "brush" | "rect";

type MossEditMaskEditorProps = {
    imageUrl?: string;
    value?: string;
    onChange: (value: string) => void;
    theme: CanvasTheme;
};

type BrushStroke = {
    tool: "brush";
    lastX: number;
    lastY: number;
};

type RectStroke = {
    tool: "rect";
    startX: number;
    startY: number;
    snapshot: ImageData;
};

const MASK_COLOR = "#ffffff";

export function MossEditMaskEditor({ imageUrl, value = "", onChange, theme }: MossEditMaskEditorProps) {
    const [tool, setTool] = useState<EditTool>("brush");
    const [brushSize, setBrushSize] = useState(32);
    const [hasImage, setHasImage] = useState(false);
    const displayRef = useRef<HTMLCanvasElement>(null);
    const maskRef = useRef<HTMLCanvasElement>(null);
    const imageRef = useRef<HTMLImageElement | null>(null);
    const strokeRef = useRef<BrushStroke | RectStroke | null>(null);

    const render = () => {
        const display = displayRef.current;
        const mask = maskRef.current;
        const image = imageRef.current;
        if (!display || !mask || !image) return;
        const context = display.getContext("2d");
        if (!context) return;
        context.clearRect(0, 0, display.width, display.height);
        context.drawImage(image, 0, 0, display.width, display.height);
        context.save();
        context.globalCompositeOperation = "screen";
        context.globalAlpha = 0.72;
        context.drawImage(mask, 0, 0);
        context.restore();
    };

    const resetMask = (nextValue: string) => {
        const display = displayRef.current;
        const mask = maskRef.current;
        if (!display || !mask) return;
        const context = mask.getContext("2d");
        if (!context) return;
        context.fillStyle = "#000000";
        context.fillRect(0, 0, mask.width, mask.height);
        if (!nextValue) {
            render();
            return;
        }
        const saved = new Image();
        saved.onload = () => {
            context.drawImage(saved, 0, 0, mask.width, mask.height);
            render();
        };
        saved.src = nextValue;
    };

    useEffect(() => {
        if (!imageUrl) {
            setHasImage(false);
            imageRef.current = null;
            return;
        }
        let cancelled = false;
        const image = new Image();
        image.onload = () => {
            if (cancelled) return;
            const display = displayRef.current;
            const mask = maskRef.current;
            if (!display || !mask) return;
            const maxSide = 1024;
            const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
            const width = Math.max(1, Math.round(image.naturalWidth * scale));
            const height = Math.max(1, Math.round(image.naturalHeight * scale));
            display.width = width;
            display.height = height;
            mask.width = width;
            mask.height = height;
            imageRef.current = image;
            setHasImage(true);
            resetMask(value);
        };
        image.src = imageUrl;
        return () => {
            cancelled = true;
        };
        // The saved mask is restored when the selected reference image or saved value changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [imageUrl, value]);

    const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const canvas = event.currentTarget;
        const rect = canvas.getBoundingClientRect();
        return {
            x: (event.clientX - rect.left) * (canvas.width / rect.width),
            y: (event.clientY - rect.top) * (canvas.height / rect.height),
            scale: canvas.width / rect.width,
        };
    };

    const beginStroke = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (event.button !== 0 || !hasImage) return;
        const mask = maskRef.current;
        const context = mask?.getContext("2d");
        if (!mask || !context) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const current = point(event);
        if (tool === "brush") {
            context.strokeStyle = MASK_COLOR;
            context.fillStyle = MASK_COLOR;
            context.lineCap = "round";
            context.lineJoin = "round";
            context.lineWidth = Math.max(1, brushSize * current.scale);
            context.beginPath();
            context.arc(current.x, current.y, Math.max(1, brushSize * current.scale / 2), 0, Math.PI * 2);
            context.fill();
            strokeRef.current = { tool: "brush", lastX: current.x, lastY: current.y };
        } else {
            strokeRef.current = {
                tool: "rect",
                startX: current.x,
                startY: current.y,
                snapshot: context.getImageData(0, 0, mask.width, mask.height),
            };
        }
        render();
    };

    const moveStroke = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const stroke = strokeRef.current;
        const mask = maskRef.current;
        const context = mask?.getContext("2d");
        if (!stroke || !mask || !context) return;
        const current = point(event);
        if (stroke.tool === "brush") {
            context.strokeStyle = MASK_COLOR;
            context.lineCap = "round";
            context.lineJoin = "round";
            context.lineWidth = Math.max(1, brushSize * current.scale);
            context.beginPath();
            context.moveTo(stroke.lastX, stroke.lastY);
            context.lineTo(current.x, current.y);
            context.stroke();
            stroke.lastX = current.x;
            stroke.lastY = current.y;
        } else {
            context.putImageData(stroke.snapshot, 0, 0);
            context.fillStyle = MASK_COLOR;
            context.fillRect(
                Math.min(stroke.startX, current.x),
                Math.min(stroke.startY, current.y),
                Math.abs(current.x - stroke.startX),
                Math.abs(current.y - stroke.startY),
            );
        }
        render();
    };

    const endStroke = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (!strokeRef.current) return;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        strokeRef.current = null;
        const mask = maskRef.current;
        if (mask) onChange(mask.toDataURL("image/png"));
    };

    const clear = () => {
        const mask = maskRef.current;
        const context = mask?.getContext("2d");
        if (!mask || !context) return;
        context.fillStyle = "#000000";
        context.fillRect(0, 0, mask.width, mask.height);
        render();
        onChange("");
    };

    return (
        <div className="space-y-2.5 rounded-xl border p-3" style={{ borderColor: theme.node.stroke }}>
            <div className="flex items-center justify-between gap-2">
                <div>
                    <div className="text-xs font-semibold" style={{ color: theme.node.text }}>局部编辑</div>
                    <div className="mt-0.5 text-[11px]" style={{ color: theme.node.muted }}>在第一张参考图上涂抹或框选需要修改的位置</div>
                </div>
                <Button type="button" size="sm" variant="ghost" onClick={clear} disabled={!hasImage}>
                    <Eraser className="size-3.5" />清除
                </Button>
            </div>
            <div className="flex items-center gap-2">
                <Button type="button" size="sm" variant={tool === "brush" ? "secondary" : "ghost"} onClick={() => setTool("brush")}>
                    <Brush className="size-3.5" />涂抹
                </Button>
                <Button type="button" size="sm" variant={tool === "rect" ? "secondary" : "ghost"} onClick={() => setTool("rect")}>
                    <Square className="size-3.5" />框选
                </Button>
                {tool === "brush" ? (
                    <label className="ml-auto flex items-center gap-2 text-[11px]" style={{ color: theme.node.muted }}>
                        笔刷 {brushSize}px
                        <input type="range" min={8} max={128} step={4} value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} />
                    </label>
                ) : null}
            </div>
            {imageUrl ? (
                <div className="overflow-hidden rounded-lg border" style={{ borderColor: theme.node.stroke, background: theme.node.fill }}>
                    <canvas
                        ref={displayRef}
                        className="block max-h-[360px] w-full cursor-crosshair touch-none object-contain"
                        onPointerDown={beginStroke}
                        onPointerMove={moveStroke}
                        onPointerUp={endStroke}
                        onPointerCancel={endStroke}
                    />
                </div>
            ) : (
                <div className="rounded-lg border border-dashed px-3 py-6 text-center text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                    请先连接至少一张参考图片，再使用涂抹或框选局部编辑
                </div>
            )}
            <canvas ref={maskRef} className="hidden" />
        </div>
    );
}
