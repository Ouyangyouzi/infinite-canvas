# MOSS

本插件在无限画布中新增一个「MOSS」图片节点，提供文本生图、Base 文本生图、图片编辑和颜色与深度控制。

## 工作流

在图像设置的「MOSS 工作流」中选择：

- **自动**：无参考图时使用 SFT 文本生图，有参考图时使用图片编辑。
- **文本生图**：MOSS-Image SFT，支持自动扩写提示词。
- **Base 文本生图**：MOSS-Image Base，支持自动扩写提示词。
- **图片编辑（二级菜单）**：可直接使用当前节点已生成的图片，无需手动连线；当前节点还没有图片时再连接 1–4 张参考图。在第一张图上用画笔涂抹或矩形框选局部，再输入修改提示词。
- **颜色与深度控制（二级菜单）**：可直接使用当前节点已生成的图片，无需手动连线；当前节点还没有图片时连接 1 张参考图。使用 MoGe 自动提取深度图，再由颜色与深度控制 LoRA 约束生成结果，输出尺寸跟随参考图。

## 质量与采样步数

MOSS 图像质量提供「自动」和四个手动档位，直接作用于主生成采样器的步数：

- **自动**：保留所选工作流的原始步数。
- **低**：15 步。
- **中**：25 步。
- **高**：40 步。
- **最高**：50 步。

档位越高，生成耗时通常越长，细节可能更充分，但并非越高越适合每张图。

## 使用

1. 在画布节点菜单新建「MOSS」节点。
2. 模型菜单选择唯一的「MOSS」。
3. 打开图像设置，在「MOSS 工作流」中选择工作流。
4. 按工作流连接参考图并填写提示词，然后生成。

默认 ComfyUI 地址为 `http://127.0.0.1:8188`，可在「设置 → 渠道」中修改。

## 依赖

- ComfyUI 自带 MOSS-Image 节点与工作流节点
- `moss_image_sft_int8_convrot.safetensors`
- `moss_image_base_int8_convrot.safetensors`
- `qwen3.5_9b_w4a8_gptq.safetensors`
- `qwen3.5_9b_int8_convrot.safetensors`
- `flux2-vae_small.safetensors`
- `moss_image_color_depth_control.safetensors`
- `moge_3_vitg_fp16.safetensors`
