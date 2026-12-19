import { definePlugin } from "@infinite-canvas/plugin-sdk";
import { setupAgentActivity } from "./hub";
import css from "./style.css?inline";

export default definePlugin({
    css,
    setup: setupAgentActivity,
});
