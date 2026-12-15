import type { PluginSettings } from "@infinite-canvas/plugin-sdk";

export const overview: PluginSettings = {
    id: "moss:overview",
    title: "使用说明",
    Content: () => (
        <div className="space-y-3 text-sm leading-6">
            <p>启用插件后，会在画布节点菜单新增「MOSS」图片节点，并自动添加「ComfyUI（本地工作流）」渠道和「MOSS」图片模型。</p>
            <div className="space-y-1">
                <p>在图像设置的「MOSS 工作流」中选择：自动、文本生图、Base 文本生图；图片编辑位于二级菜单。</p>
                <p>· 自动：没有参考图时使用文本生图，有参考图时使用图片编辑。</p>
                <p>· 图片编辑：连接 1–4 张参考图，可使用画笔涂抹或矩形框选局部后输入修改要求。</p>
            </div>
            <p>默认连接本机 127.0.0.1:8188，可在「设置 → 渠道」里修改 ComfyUI 地址。</p>
        </div>
    ),
};
