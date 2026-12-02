import test from "node:test";
import assert from "node:assert/strict";
import {createHash, webcrypto} from "node:crypto";
import {normalizeFieldDevicePolicy, fieldDevicePolicyDigestInput, createFieldDeviceLease, validateFieldDeviceLease, assertFieldDeviceLease, createFieldDevicePolicyTimer} from "../src/lib/field-device-policy.js";

const policy = {schemaVersion:1,offlineAllowed:true,allowSourceOriginals:true,allowedSensitivities:["internal","confidential","restricted"],maxOfflineHours:8,autoLockMinutes:5,retentionHours:24};
const scope = {accountId:"custody-a",projectId:"project-a",engagementId:"engagement-a"}, now = Date.parse("2026-10-20T12:00:00.000Z");

test("local policy and lease bind exact scope, canonical definition and bounded expiry without inventing legacy permission", async () => {
  assert.equal(normalizeFieldDevicePolicy(undefined),undefined);assert.equal(await createFieldDeviceLease(undefined,scope,{now,crypto:webcrypto}),null);assert.deepEqual(assertFieldDeviceLease(undefined,null),{status:"legacy_unconfigured"});
  const lease=await createFieldDeviceLease(policy,scope,{now,crypto:webcrypto});assert.equal(lease.policySha256,createHash("sha256").update(fieldDevicePolicyDigestInput(policy)).digest("hex"));assert.equal(lease.expiresAt,"2026-10-20T20:00:00.000Z");assert.equal(lease.retentionReviewAt,"2026-10-21T12:00:00.000Z");
  assert.equal((await validateFieldDeviceLease(policy,lease,{scope,now,crypto:webcrypto,sensitivity:"confidential",includesOriginals:true})).status,"configured");
  const deny=(changedPolicy,changedLease=lease,extra={})=>assert.rejects(validateFieldDeviceLease(changedPolicy,changedLease,{scope,now,crypto:webcrypto,...extra}),error=>error.code==="FIELD_DEVICE_POLICY");
  await deny({...policy,offlineAllowed:false});await deny({...policy,allowSourceOriginals:false},lease,{includesOriginals:true});await deny({...policy,allowedSensitivities:["internal"]},lease,{sensitivity:"restricted"});
  await deny(policy,{...lease,scope:{...scope,accountId:"other"}});await deny(policy,{...lease,policySha256:"0".repeat(64)});await deny(policy,{...lease,expiresAt:"2026-10-25T12:00:00.000Z"});await deny(policy,lease,{now:Date.parse(lease.expiresAt)});await deny(policy,null);await deny(undefined,lease);
  for(const invalid of [{...policy,offlineAllowed:"true"},{...policy,autoLockMinutes:0},{...policy,maxOfflineHours:721},{...policy,retentionHours:8761},{...policy,allowedSensitivities:["internal","internal"]},{...policy,remoteWipe:true}])assert.throws(()=>normalizeFieldDevicePolicy(invalid));
});

test("a single resettable timer locks on activity inactivity or lease expiry without polling or data deletion", async () => {
  let time=now,sequence=0;const scheduled=new Map(),cleared=[],locks=[];
  const lease=await createFieldDeviceLease(policy,scope,{now,crypto:webcrypto});
  const timer=createFieldDevicePolicyTimer({policy,lease,now:()=>time,schedule:(callback,delay)=>{const id=++sequence;scheduled.set(id,{callback,delay});return id;},cancel:id=>{cleared.push(id);scheduled.delete(id);},onLock:message=>locks.push(message)});
  assert.equal(scheduled.size,1);assert.equal([...scheduled.values()][0].delay,300000);time+=60000;timer.activity();assert.equal(scheduled.size,1);assert.equal(cleared.length,1);
  time+=300000;[...scheduled.values()][0].callback();assert.match(locks[0],/idle period/);timer.activity();assert.equal(sequence,2);timer.stop();
  time=Date.parse(lease.expiresAt)-1000;let pending;createFieldDevicePolicyTimer({policy,lease,now:()=>time,schedule:(callback,delay)=>{pending=callback;assert.equal(delay,1000);return 1;},cancel(){},onLock:message=>locks.push(message)});time+=1000;pending();assert.match(locks[1],/lease expired/);
});
