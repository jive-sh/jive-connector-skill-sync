import { defineApp } from "convex/server";
import skillFilesSkillSync from "jive-connector-skill-sync/convex.config.js";

const app = defineApp();
app.use(skillFilesSkillSync);

export default app;
