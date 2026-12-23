import {describe,expect,it} from "vitest";
import {parseBoundSession} from "./bound-session";
const origin="https://matrix.example.test";
const valid={homeserverOrigin:origin,userId:"@inc_actor:pilot.invalid",deviceId:"INC_12345678-1234-1234-1234-123456789012",accessToken:"synthetic-token",deviceBinding:"a".repeat(43)};
describe("bound account session",()=>{
  it("returns only the expected device-scoped response",()=>expect(parseBoundSession({...valid,unrelated:"discard"},origin)).toEqual(valid));
  for(const [key,value] of [["homeserverOrigin","https://other.invalid"],["userId","https://other.invalid"],["deviceBinding","bad"],["deviceId","*"],["accessToken",""]])it(`rejects invalid ${key}`,()=>expect(()=>parseBoundSession({...valid,[key]:value},origin)).toThrow("signin-failed"));
});
