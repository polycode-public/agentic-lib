// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// Why CloudFormation took a change back, in words for a person who does not know it.

const quotaPage = (region) => `https://${region}.console.aws.amazon.com/servicequotas/home/services/lambda/quotas/L-B99A9384`;
const reserveStep = (region, value) => `Set \`concurrency: ${value}\` in site/settings.mjs, or take the reserve out of the function of your own stack. For a larger quota, ask AWS at ${quotaPage(region)}`;

// What a person does about a refusal that an account meets when it is new.
const STEPS = [
  [({ reason }) => /UnreservedConcurrentExecution/.test(reason), (region) => `The quota of this account is too small to keep a part of it for one function. ${reserveStep(region, "null")}`],
  [({ reason }) => /account must be verified/i.test(reason), () => "AWS has not verified this account yet. Ask for it in a case under Account and billing, which costs nothing: https://console.aws.amazon.com/support/home"],
  [({ reason }) => /not authorized to perform|AccessDenied/i.test(reason), (region) => `The role by which CloudFormation makes resources may not do that. The CDK bootstrap of ${region} gives that role its policies, and the organisation of the account can take rights away. An administrator of the account looks at both`],
  [({ reason }) => /already exists|already own it|bucket name is not available/i.test(reason), () => "The name is taken: by something in this account that this stack did not make, or, for a bucket, by anybody in AWS. Give the resource another name, or delete the other one when it is yours and nothing uses it"],
  [({ type }) => type === "AWS::PricingPlanManager::Subscription", () => "The plan of CloudFront was refused. It needs an account on the paid plan of AWS, an account has three plans Free at most, and a plan does not take each rule of the firewall, such as a limit for a part of the paths. `plan: null` in site/settings.mjs pays for the firewall by use"],
];

// The log of a public repository is public. So the values that a refusal repeats go out of it: a policy or another document, an encoded message of IAM, and
// what a property had.
const MOST = 400;
function clean(reason) {
  const text = reason
    .replace(/^Resource handler returned message: "?/, "")
    .replace(/ ?\((?:Service|RequestToken)\b.*$/s, "")
    .replace(/Encoded authorization failure message:\s*\S+/gi, "")
    .replace(/\{.*\}?/s, "{...}")
    .replace(/\bvalue:? (['"]).*?\1/gis, "value '...'")
    .replace(/\s+/g, " ")
    .replace(/[".\s]+$/, "");
  return text.length > MOST ? `${text.slice(0, MOST)}...` : text;
}

// The first refusal of the last change: { id, type, reason }. The events come with the newest first. The ones after it are of resources that
// were stopped because of it.
export function refusalIn(events, stackId) {
  const isStack = ({ PhysicalResourceId }) => PhysicalResourceId === stackId;
  const start = events.findIndex((event) => isStack(event) && /^(CREATE|UPDATE)_IN_PROGRESS$/.test(event.ResourceStatus));
  const last = start === -1 ? events : events.slice(0, start);
  const failed = last.filter((event) => !isStack(event) && /^(CREATE|UPDATE)_FAILED$/.test(event.ResourceStatus) && !/cancelled/i.test(event.ResourceStatusReason ?? "")).at(-1);
  return failed && { id: failed.LogicalResourceId, type: failed.ResourceType, reason: clean(failed.ResourceStatusReason ?? "AWS gave no reason") };
}

const LEFT = {
  ROLLBACK_COMPLETE: "It is a new stack, and AWS took away what it had made. The next deploy makes it again, and nobody has to delete anything",
  UPDATE_ROLLBACK_COMPLETE: "AWS put the stack back to what it was before",
};
export const isTakenBack = ({ StackStatus = "" }) => /ROLLBACK|_FAILED$/.test(StackStatus);

// One stack that was taken back, in some sentences with no full stop at the end.
export function explain({ StackName, StackId, StackStatus }, events) {
  const region = StackId.split(":")[3];
  const refusal = refusalIn(events, StackId);
  const page = `https://${region}.console.aws.amazon.com/cloudformation/home?region=${region}#/stacks`;
  const step = refusal && STEPS.find(([is]) => is(refusal))?.[1](region);
  return [
    refusal ? `AWS refused ${refusal.id} (${refusal.type}) of the stack ${StackName}: ${refusal.reason}` : `The stack ${StackName} was not changed. Its events name the cause: ${page}`,
    LEFT[StackStatus] ?? `AWS could not put the stack ${StackName} back by itself (${StackStatus}). A person looks at it: ${page}`,
    ...(step ? [step] : []),
  ].join(". ");
}

// What says that a stack is as it was: the same one, with the same last change.
const markOf = (stack) => stack && [stack.StackId, stack.StackStatus, stack.LastUpdatedTime].join();
export const marksOf = (live, list) => new Map(list.map((one) => [one.name, markOf(live.stack(one))]));
// The stacks that changed after `marks`. One that an earlier deploy left as taken back says nothing of a fault of this one.
export const changedSince = (live, list, marks) => list.map((one) => [one, live.stack(one)]).filter(([{ name }, stack]) => stack && markOf(stack) !== marks.get(name)).map(([, stack]) => stack);

// The stacks of `list` that were taken back, explained. A read that fails must not hide the fault that is told.
export function explainAll(live, read) {
  try {
    return read().filter(isTakenBack).map((stack) => explain(stack, live.events(stack))).join(". ");
  } catch {
    return "";
  }
}

// The stacks of this stage that were taken back since the deploy began. The job way-back has a machine of its own and knows nothing else of the deploy.
export function lastRefusal(live, { region, repository, stage }, since) {
  try {
    const regions = [...new Set([region, "us-east-1"])].filter((at) => live.reaches(at));
    const tag = ({ Tags = [] }, name) => Tags.find(({ Key }) => Key === name)?.Value;
    const mine = live.stacks(regions).filter((stack) => tag(stack, "repository") === repository && (tag(stack, "stage") ?? "prod") === stage);
    return explainAll(live, () => mine.filter(({ LastUpdatedTime, CreationTime }) => Date.parse(LastUpdatedTime ?? CreationTime) >= since));
  } catch {
    return "";
  }
}

// AWS refuses a reserve that leaves less than this for the other functions. Its page says 100, and its refusal in an account with a quota of 10 says 10.
const LEAST_FREE = 10;

// Throws before the deploy when the functions of the stacks reserve more than the quota of the account gives. A role that may not read the
// quota says nothing, and then AWS refuses it in the deploy.
export function checkReserves(live, stacks) {
  const reserved = Map.groupBy(stacks.filter(({ reserves }) => reserves > 0), ({ region }) => region);
  for (const [region, list] of reserved) {
    const wanted = list.reduce((sum, { reserves }) => sum + reserves, 0);
    const { quota } = live.quota(region) ?? {};
    if (quota !== undefined && quota - wanted < LEAST_FREE) {
      throw new Error(`nothing was changed. ${list.map(({ name }) => name).join(" and ")} reserves ${wanted} requests at once for its functions. This account can run ${quota} at once in ${region}, and AWS wants ${LEAST_FREE} of them free, so it would refuse. ${reserveStep(region, '"auto"')}`);
    }
  }
}
