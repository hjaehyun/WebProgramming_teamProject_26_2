import { entryWeatherPost } from "@/server/entry-handlers";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return entryWeatherPost(request, (await context.params).id);
}
