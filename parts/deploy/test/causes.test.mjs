// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// What a person reads when AWS refuses a resource, from messages in the form of AWS.

import assert from "node:assert/strict";
import { test } from "node:test";
import { explain } from "../files/lib/deploy/causes.mjs";

const StackId = "arn:aws:cloudformation:us-east-1:111122223333:stack/app-site/1";
const told = (LogicalResourceId, ResourceType, ResourceStatusReason) =>
  explain({ StackName: "app-site", StackId, StackStatus: "ROLLBACK_COMPLETE" }, [
    { LogicalResourceId, ResourceType, ResourceStatus: "CREATE_FAILED", ResourceStatusReason, PhysicalResourceId: "" },
    { LogicalResourceId: "app-site", ResourceType: "AWS::CloudFormation::Stack", ResourceStatus: "CREATE_IN_PROGRESS", PhysicalResourceId: StackId },
  ]);
const handler = (text, code) => `Resource handler returned message: "${text}" (RequestToken: 0e1f, HandlerErrorCode: ${code})`;

test("the quota, the plan, a name that is taken and a missing right each have the step that comes next", () => {
  const quota = told("Api", "AWS::Lambda::Function", handler("Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value of [10]. (Service: Lambda, Status Code: 400, Request ID: 1)", "InvalidRequest"));
  assert.match(quota, /minimum value of \[10\]\. It is a new stack.*`concurrency: null`.*us-east-1\.console\.aws\.amazon\.com\/servicequotas/);
  const plan = told("Plan", "AWS::PricingPlanManager::Subscription", handler("Resource is not eligible for this subscription tier (Service: PricingPlanManager, Status Code: 400, Request ID: 1)", "InvalidRequest"));
  assert.match(plan, /not eligible for this subscription tier\. .*The plan of CloudFront was refused\..*`plan: null`/);
  for (const reason of [
    handler("app-files already exists (Service: S3, Status Code: 0, Request ID: null)", "AlreadyExists"),
    "The requested bucket name is not available. The bucket namespace is shared by all users of the system. Please select a different name and try again. (Service: S3, Status Code: 409)",
  ]) assert.match(told("Files", "AWS::S3::Bucket", reason), /The name is taken: .*another name, or delete the other one when it is yours/);
  const denied = told("ApiRole", "AWS::IAM::Role", handler("User: arn:aws:sts::111122223333:assumed-role/cdk-hnb659fds-cfn-exec-role-111122223333-us-east-1/AWSCloudFormation is not authorized to perform: iam:CreateRole on resource: arn:aws:iam::111122223333:role/app-site-api with an explicit deny in a service control policy (Service: Iam, Status Code: 403, Request ID: 1)", "AccessDenied"));
  assert.match(denied, /not authorized to perform: iam:CreateRole .*service control policy\. .*The role by which CloudFormation makes resources may not do that\. The CDK bootstrap of us-east-1/);
  assert.doesNotMatch(denied, /plan of CloudFront|Status Code|RequestToken/);
  const verify = told("Distribution", "AWS::CloudFront::Distribution", "Access denied for operation 'AWS::CloudFront::Distribution': Your account must be verified before you can add new CloudFront resources.");
  assert.match(verify, /AWS has not verified this account yet/);
});

test("no policy, no encoded message, no value of a property and no second line comes out of a refusal", () => {
  const policy = told("ApiRole", "AWS::IAM::Role", handler('The policy is not valid: {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"s3:Hidden"}]} (Service: Iam, Status Code: 400)', "InvalidRequest"));
  assert.match(policy, /The policy is not valid: \{\.\.\.\}\. It is a new stack/);
  const encoded = told("Api", "AWS::EC2::Instance", "You are not authorized to perform this operation. Encoded authorization failure message: aB3-xyz_hidden09 (Service: Ec2, Status Code: 403)");
  const value = told("Api", "AWS::Lambda::Function", handler("1 validation error detected: Value 'hidden' at 'environment.variables.KEY' failed to satisfy constraint:\nMember must have length less than or equal to 4", "InvalidRequest"));
  assert.match(value, /Value '\.\.\.' at 'environment\.variables\.KEY' failed to satisfy constraint: Member/i);
  for (const text of [policy, encoded, value]) assert.doesNotMatch(text, /hidden|\n/i);
  assert.ok(told("Api", "AWS::Lambda::Function", "x".repeat(5000)).length < 700);
});
