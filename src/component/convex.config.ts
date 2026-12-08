import { defineComponent } from "convex/server";
import { v } from "convex/values";

export default defineComponent("skillFilesSkillSync", {
  env: {
    CONNECTION_KEY: v.optional(v.string()),
    SKILL_SYNC_API_URL: v.optional(v.string()),
  },
});
