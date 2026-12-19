import type { PluginSettings } from "@infinite-canvas/plugin-sdk";

export const overview: PluginSettings = {
    id: "tela-h3:overview",
    title: "使用说明",
    Content: () => (
        <div className="space-y-3 text-sm leading-6">
            <p>启用插件后，会在画布节点菜单新增「Tela-H3」视频节点，并自动添加「ComfyUI（本地工作流）」渠道和「Tela-H3」视频模型。</p>
            <div className="space-y-1">
                <p>在模型菜单选择 Tela-H3，再到视频设置的「采样」中选择一采、Pika 4+2 原生放大或二采放大：</p>
                <p>· 一采：Pika 6 步直接生成，速度最快。</p>
                <p>· Pika 4+2 原生放大：官方 MieTelaNativeUpscaleSettings，M+N=4+2；上方选择的分辨率是最终交付尺寸，插件自动按 2 倍内部放大反推基础尺寸。</p>
                <p>· 二采放大：Pika 6 步一采后，3D Latent Upscale 放大 AV Latent，再用 TaoMate 3 步、denoise 0.2 细化画面，并保留一采音轨。</p>
                <p>· 文生视频：首尾帧模式，不连接媒体。</p>
                <p>· 图生视频：首尾帧模式，连接 1 张首帧，可选再连接 1 张尾帧。</p>
                <p>· 参考生视频：全能参考模式，连接最多 9 张参考图、1 段参考视频和 3 段参考音频。</p>
            </div>
            <p>默认连接本机 127.0.0.1:8188，可在「设置 → 渠道」里修改 ComfyUI 地址。模型文件使用你当前 ComfyUI 中已安装的 MiniMax H3、Pika 和 TaoMate 权重。</p>
        </div>
    ),
};
