import { connector } from "./connector";

export const { create, get, list, update, remove, listSkills, listFiles, readFile, writeFile } = connector.resourceType("library");
