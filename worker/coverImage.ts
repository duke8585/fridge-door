import { z } from "zod";
import { coverPrompt } from "../shared/coverArt";
import type { Recipe } from "../shared/schema";

export const COVER_MODEL = "@cf/black-forest-labs/flux-2-klein-9b";
export const DESCRIPTION_MODEL = "@cf/openai/gpt-oss-120b";

const instructions =
  "Describe the finished dish to a food photographer. Read the ingredients, quantities and ALL steps to infer what is visible when served. " +
  "Describe shape, texture, colours, number of pieces and exact arrangement when specified. Respect the recipe, include only what it calls for, " +
  "without adding garnishes. One sentence of at most 45 words, plain visual language, no preamble.";

const chat = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })) });
type CoverRecipe = Pick<Recipe, "id" | "title" | "sections" | "steps_md" | "tags">;

async function describe(ai: Ai, { id, title, sections, steps_md, tags }: CoverRecipe): Promise<string | undefined> {
  try {
    const response = await ai.run(DESCRIPTION_MODEL, {
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: JSON.stringify({ id, title, sections, steps_md, tags }) },
      ],
      max_tokens: 2000,
    });
    return chat.safeParse(response).data?.choices[0]?.message.content.trim();
  } catch (error) {
    console.warn("Cover description unavailable, using recipe directly", error);
    return undefined;
  }
}

/** Only the fields needed for the dish go to the writer. Private notes and source links stay out. */
export async function drawCover(ai: Ai, recipe: CoverRecipe): Promise<string | undefined> {
  const description = await describe(ai, recipe);
  const form = new FormData();
  form.set("prompt", coverPrompt(recipe, description));
  form.set("width", "1024");
  form.set("height", "1024");
  const body = new Response(form);
  const { image } = await ai.run(COVER_MODEL, { multipart: { body: body.body!, contentType: body.headers.get("content-type")! } });
  return image;
}
