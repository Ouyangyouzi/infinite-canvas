# Tela-H3

本插件在无限画布中新增名为「Tela-H3」的视频节点，接入本机 ComfyUI-Mie-Tela 的文生视频、图生视频和参考生视频。

## 启用后

插件会在渠道设置中自动添加「ComfyUI（本地工作流）」渠道，并提供唯一的「Tela-H3」视频模型。采样方式在视频设置中选择：

- 一采：文生、图生和参考生视频均使用单阶段采样，速度更快。
- 二采放大：先低分辨率首采，再放大 AV Latent，并用 TaoMate 三阶段模型细化；参考生视频保留首采音轨。

每次生成只保存并返回最终输出的一支 MP4 视频。首采中间结果、预览图片和重复的无音轨副本不会写入画布。

默认 ComfyUI 地址为 `http://127.0.0.1:8188`，可在「设置 → 渠道」中修改。

## 三种生成方式

在画布节点菜单新建「Tela-H3」节点，在模型菜单选择「Tela-H3」，再打开视频设置，在「采样」中选择「一采」或「二采放大」，然后填写提示词：

1. **文生视频**：保持「首尾帧模式」，不要连接图片、视频或音频。
2. **图生视频**：保持「首尾帧模式」，连接 1 张图片作为首帧；再连接第 2 张图片可指定尾帧。
3. **参考生视频**：切换为「全能参考模式」，可连接最多 9 张参考图、1 段参考视频和 3 段参考音频。

## 依赖

需要在 ComfyUI 中安装并启用 ComfyUI-Mie-Tela，同时准备以下节点与权重：

- Mie-Tela 的 `MieTelaFL2VASampler`、`MieTelaRef2VASampler`、`MieTelaAddLoRA`
- ComfyUI 自带的 `CreateVideo` 与 `SaveVideo` 视频输出节点
- MiniMax H3 FL2VA / Ref2VA 模型、Qwen3-VL 文本编码器、视频和音频 VAE
- Pika H3 FL2VA / Ref2VA LoRA、TaoMate-H3 三阶段 LoRA
- `minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors`
