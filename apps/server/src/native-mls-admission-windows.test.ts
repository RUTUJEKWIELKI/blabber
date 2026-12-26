import { strict as assert } from "node:assert";
import test from "node:test";
import { activationWindow, DAY_MS, generationWindow, packageDeadline } from "./native-mls-admission-windows";

test("asynchronous participants return hours apart; only explicitly opted-in windows span those visits",()=>{
  const requested=Date.UTC(2026,0,1), hour=3_600_000;
  const rendezvous=new Date(requested+generationWindow(true));
  const recipientVisit=new Date(requested+36*hour);
  assert.ok(recipientVisit<rendezvous);
  assert.ok(recipientVisit.getTime()>requested+generationWindow(false));
  const signed=new Date(+recipientVisit+23*hour).toISOString();
  const coordinatorReturns=new Date(+recipientVisit+19*hour);
  assert.ok(packageDeadline(recipientVisit,rendezvous,signed)!>coordinatorReturns);
  assert.ok(packageDeadline(recipientVisit,rendezvous)!<coordinatorReturns);
  assert.ok(+coordinatorReturns+activationWindow(false)<+coordinatorReturns+12*hour);
  assert.ok(+coordinatorReturns+activationWindow(true)>+coordinatorReturns+12*hour);
});

test("signed publication deadline is absolute; old or future-skewed keys cannot gain a fresh lifetime",()=>{
  const now=new Date("2026-01-03T02:00:00.000Z"), end=new Date(+now+DAY_MS*3);
  const until=new Date(+now+DAY_MS);
  assert.equal(packageDeadline(now,end,until.toISOString())?.toISOString(),until.toISOString());
  assert.equal(packageDeadline(new Date(+now+60_000),end,until.toISOString())?.toISOString(),until.toISOString());
  for(const stamp of [now.toISOString(),new Date(+now-1).toISOString(),new Date(+until+1).toISOString(),"nope","2026-01-03T03:00:00Z"])
    assert.equal(packageDeadline(now,end,stamp),null);
  const lastMinute=new Date(+now+60_000);
  assert.equal(packageDeadline(now,lastMinute,until.toISOString())?.toISOString(),lastMinute.toISOString());
  assert.equal(packageDeadline(now,now,until.toISOString()),null);
});
