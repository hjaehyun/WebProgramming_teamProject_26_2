import "server-only";
import {z} from "zod";
import {authenticated,body,json,mutation,rpcError,run} from "./request";
import {dateSchema,entrySchema,seoulDate} from "./core/domain";
import {removeArtworkFolder} from "./artwork-files";
import {entryView} from "./data";
import {lookupWeather,lookupWeatherOrThrow,readCoords,weatherEnabled,WeatherLookupError} from "./weather";
export function entryPost(request:Request) { return run(async()=>{
  mutation(request);const {db}=await authenticated();
  const input=await body(request);
  const p=z.object({date:dateSchema,entry:z.object({id:z.uuid(),text:entrySchema.shape.content})}).parse(input);
  // Client timestamps/location are never authoritative and aren't persisted.
  const r=await db.rpc("save_team_entry",{p_id:p.entry.id,p_content:p.entry.text,p_date:p.date});rpcError(r.error);
  let row=r.data;
  // Coordinates are used for this lookup only. A missing or failed lookup never fails the save.
  // The current weather belongs only to today's fragments; a fragment added to a past day gets none.
  const coords=weatherEnabled()&&!row.weather_code&&p.date===seoulDate()?readCoords(input):null;
  if(coords) try {
    const w=await lookupWeather(coords);
    if(w&&!(await db.rpc("set_entry_weather",{p_id:row.id,p_code:w.weather,p_temp:w.tempC})).error) row={...row,weather_code:w.weather,temp_c:w.tempC};
  } catch { /* saved without weather */ }
  return json({entry:entryView(row)});
}); }

export function entryWeatherPost(request: Request, id: string) {
  return run(async () => {
    mutation(request);
    const { db, user } = await authenticated();
    z.uuid().parse(id);
    if (!weatherEnabled()) return json({ code: "weather_disabled", error: "날씨 서비스 연결 설정이 필요해요." }, 503);

    const readOwnedEntry = async () => {
      const result = await db.from("entries").select("id,entry_date,created_at,weather_code,temp_c")
        .eq("id", id).eq("user_id", user.id).maybeSingle();
      if (result.error) throw result.error;
      return result.data;
    };
    const missing = () => json({ code: "entry_missing", error: "날씨를 기록할 조각을 찾지 못했어요." }, 404);
    const persistFailure = () => json({ code: "weather_write_failed", error: "조회한 날씨를 저장하지 못했어요. 다시 확인해 주세요." }, 503);
    const reply = (row: { id: string; weather_code: string; temp_c: number | string }) =>
      json({ entry: { id: row.id, weather: { weather: row.weather_code, tempC: Number(row.temp_c) } } });

    const entry = await readOwnedEntry();
    if (!entry) return missing();
    if (entry.weather_code) return reply(entry);
    if (entry.entry_date !== seoulDate())
      return json({ code: "entry_date", error: "날씨는 조각을 작성한 당일에만 추가할 수 있어요." }, 409);
    const input = await body(request);
    const coords = readCoords(input);
    if (!coords) return json({ code: "unsupported_location", error: "기상청 예보를 조회할 수 있는 국내 위치가 필요해요." }, 422);

    let weather;
    try { weather = await lookupWeatherOrThrow(coords, new Date(entry.created_at)); }
    catch (error) {
      if (error instanceof WeatherLookupError) return json({ code: error.code, error: error.message }, error.status);
      throw error;
    }
    const result = await db.rpc("set_entry_weather", { p_id: id, p_code: weather.weather, p_temp: weather.tempC });
    if (result.error) return persistFailure();
    // The write-once RPC can skip a deleted entry or one already completed by another tab.
    const stored = await readOwnedEntry();
    if (!stored) return missing();
    return stored.weather_code ? reply(stored) : persistFailure();
  });
}

export function entryChange(request:Request,id:string,remove=false) {return run(async()=>{
  mutation(request);const {db,user}=await authenticated();z.uuid().parse(id);
  if(remove) {
    // Capture only an owned connection ID before the last-entry trigger removes its row.
    // A cleanup lookup must never make the established entry deletion unavailable.
    let connectionId:string|null=null;
    try {
      const entry=await db.from("entries").select("entry_date").eq("id",id).eq("user_id",user.id).maybeSingle();
      if(entry.data) {
        const connected=await db.from("daily_connections").select("id").eq("user_id",user.id).eq("entry_date",entry.data.entry_date).maybeSingle();
        connectionId=connected.data?.id??null;
      }
    } catch { /* New connection cleanup is best effort; account deletion also walks the user folder. */ }
    // The fragment goes to the trash; the last fragment of a day takes its picture along (returned
    // id). The picture's files stay so it can be restored; trash purging removes them.
    const r=await db.rpc("remove_team_entry",{p_id:id});rpcError(r.error);
    if(connectionId) try {
      const remaining=await db.from("daily_connections").select("id").eq("user_id",user.id).eq("id",connectionId).maybeSingle();
      if(!remaining.error&&!remaining.data) await removeConnectionFiles(user.id,`connection-${connectionId}`);
    } catch { console.warn("Connection file cleanup deferred"); }
    return json({ok:true,artworkRemoved:Boolean(r.data)});
  }
  const p=z.object({text:entrySchema.shape.content}).parse(await body(request));
  const r=await db.rpc("edit_entry",{p_id:id,p_content:p.text});
  rpcError(r.error);return json({ok:true});
});}
// The connection's row is already gone, so a failure here only leaves unreachable files behind;
// account deletion removes the whole user folder later. It never fails the response.
async function removeConnectionFiles(userId:string,folder:string) {
  try { await removeArtworkFolder(userId,folder); }
  catch { console.error("Artwork file cleanup deferred",{id:folder}); }
}
