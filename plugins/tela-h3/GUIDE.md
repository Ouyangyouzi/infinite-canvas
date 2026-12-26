# Tela-H3 V2

当前插件已升级到官方 V2 工作流。模型、LoRA、VAE、参考节点和二采参数均按 V2 工作流配置。

v2.4.7：适配 ComfyUI-Mie-Tela 0.28.0 / Tela v0.6.1；内置 V2 工作流保持原有节点接线（旧工作流沿用运行时默认行为）。

v2.4.6：适配 ComfyUI-Mie-Tela 0.24.4 / Tela v0.5.25；修复参考生视频二采把图像输出误接为 Latent 放大输入的问题（改用 AV Latent 输出端口）。

## 下载源
- 原作者夸克网盘：https://pan.quark.cn/s/59bafd8bf39d#/list/share/1e5981fb68a34b3bae853573a4f35482
- 分享目录：工作流集 / B站视频：Tela_MiniMax-H3
- 目录 fid：1e5981fb68a34b3bae853573a4f35482
- 下载方式：勾选单个文件 → 下载助手 → API 下载 → 复制链接或直接下载。

## 采样说明
- 一采：Pika 6 步直接生成，速度最快。
- Pika 4+2 原生放大：官方 MieTelaNativeUpscaleSettings，M+N=4+2；上方选择的分辨率是最终交付尺寸，插件自动按 2 倍内部放大反推基础尺寸。
- 二采放大：Pika 6 步一采 → 3D Latent Upscale 放大 AV Latent → TaoMate 3 步、denoise 0.2 细化画面，并保留一采音轨。

## 功能
- 文生视频：MieTelaFL2VASamplerV2
- 首尾帧图生视频：MieTelaFL2VAReferences + MieTelaFL2VASamplerV2
- 参考生视频：MieTelaRef2VAReferences + MieTelaRef2VASamplerV2
- 二采放大：pika 一采 → 3D Latent Upscale → TaoMate 三阶细化 → 单个 MP4 输出
- Pika 4+2 原生放大：官方 MieTelaNativeUpscaleSettings，M+N=4+2、scale=2、同一 Pika 模型/LoRA、单个 MP4 输出

## 默认模型
- 主模型：MiniMax-H3/minimax_h3_fl2va_pruned_int8_convrot.safetensors、minimax_h3_ref2va_pruned_int8_convrot.safetensors
- 文本编码器：MiniMax-H3/qwen3vl_32b_minimax_h3_int8_convrot.safetensors
- VAE：MiniMax-H3/minimax_h3_video_vae_int8_convrot.safetensors、minimax_h3_audio_vae_fp32.safetensors
- LoRA：MiniMax-H3/pika_h3_flex_fl2va_v1_bf16.safetensors、pika_h3_flex_ref2va_v1_bf16.safetensors、TaoMate-H3-3step-ComfyUI.safetensors
- 二采放大器：minimax_h3_latent_upscaler_3d_conv_v1/minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors
- 原生放大器：minimax_h3_latent_upscaler_3d_conv_v1/minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors
