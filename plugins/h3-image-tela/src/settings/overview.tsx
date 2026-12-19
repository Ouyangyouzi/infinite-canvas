import type { PluginSettings } from "@infinite-canvas/plugin-sdk";

export const overview: PluginSettings = {
    id: "h3-image-tela:overview",
    title: "使用说明",
    Content: () => (
        <div className="space-y-3 text-sm leading-6">
            <p>启用插件后，会在画布节点菜单新增「H3 Image Tela」图片节点，并自动添加「ComfyUI（本地工作流）」渠道下的「H3 Image Tela」图片模型。</p>
            <div className="space-y-1">
                <p>在图像设置的「H3 Image Tela 工作流」中选择：</p>
                <p>· 自动：没有参考图时使用文生图，有参考图（含当前节点已生成的图片）时使用图片编辑。</p>
                <p>· 文生图：始终按提示词生成新图片，忽略参考图。</p>
                <p>· 图片编辑：使用当前图片或连接的参考图，在提示词中用 &lt;Picture 1&gt; 指代第 1 张参考图（也支持“图片1”）。</p>
            </div>
            <p>质量档位对应采样步数：自动 = 模型原生调度（0），低 = 12 步，中 = 20 步，高 = 30 步，极高 = 40 步，最高 = 50 步。</p>
            <p>默认连接本机 127.0.0.1:8188，可在「设置 → 渠道」里修改 ComfyUI 地址。</p>
        </div>
    ),
};
