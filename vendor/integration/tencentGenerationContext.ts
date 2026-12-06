import { binding } from "../../src/binding";
export async function resolveTencentGenerationContext() {
  return binding().generation();
}
