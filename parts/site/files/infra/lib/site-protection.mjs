// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What prod has more than another stage: the firewall with a limit for each address, the plan that pays for it, a budget and an alarm.

import { Duration } from "aws-cdk-lib";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as actions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as iam from "aws-cdk-lib/aws-iam";
import { CfnSubscription } from "aws-cdk-lib/aws-pricingplanmanager";
import * as sns from "aws-cdk-lib/aws-sns";
import * as wafv2 from "aws-cdk-lib/aws-wafv2";

const PLANS = ["FREE", "PRO", "BUSINESS", null];
const MANAGED = ["AWSManagedRulesAmazonIpReputationList", "AWSManagedRulesKnownBadInputsRuleSet", "AWSManagedRulesCommonRuleSet"];

const seen = (metricName) => ({ cloudWatchMetricsEnabled: true, sampledRequestsEnabled: true, metricName });

// A plan takes one limit for each address, and none that counts a part of the paths. On 2027-01-02 AWS refused the plan FREE for a firewall with a
// second limit on /api/ ("not eligible for this subscription tier"), and took it without that one. The table of the plans names no such case:
// https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html. It does not say either that PRO or BUSINESS takes one,
// and nobody has tried. So only a firewall that is paid by use has the limit of the API.
export const limitsApi = ({ plan, apiRequests }) => plan === null && (apiRequests ?? null) !== null;

// The plan Free takes five rules, and these are four, or five when the firewall is paid by use.
export function firewall(stack, id, set) {
  const { requests, apiRequests } = set;
  const limit = (name, count, priority, scopeDownStatement) => {
    // AWS WAF takes no smaller limit than 10.
    if (!Number.isInteger(count) || count < 10) throw new Error(`site/settings.mjs: ${name} must be a whole number from 10`);
    return { name, priority, action: { block: {} }, statement: { rateBasedStatement: { limit: count, aggregateKeyType: "IP", evaluationWindowSec: 300, scopeDownStatement } }, visibilityConfig: seen(name) };
  };
  // CloudFront decodes and shortens a path before it chooses the API, and the firewall gets the path as it was sent. So //api/x,
  // /%61pi/x and /api/..%2Fx are requests to the API too. In each of them the decoded path holds /api/, at its start or not.
  const toApi = { byteMatchStatement: { fieldToMatch: { uriPath: {} }, positionalConstraint: "CONTAINS", searchString: "/api/", textTransformations: [{ priority: 0, type: "URL_DECODE" }] } };
  const managed = MANAGED.map((name, index) => ({ name, priority: index + 2, overrideAction: { none: {} }, statement: { managedRuleGroupStatement: { vendorName: "AWS", name } }, visibilityConfig: seen(name) }));
  return new wafv2.CfnWebACL(stack, "Firewall", {
    name: id,
    scope: "CLOUDFRONT",
    defaultAction: { allow: {} },
    visibilityConfig: seen(id),
    rules: [limit("requests", requests, 0), ...(limitsApi(set) ? [limit("apiRequests", apiRequests, 1, toApi)] : []), ...managed],
  });
}

// The subscription refers to both, so CloudFormation makes it last and ends it first. AWS refuses to delete a distribution with a plan.
export function subscribe(stack, { plan, distribution, acl }) {
  if (!PLANS.includes(plan)) throw new Error(`site/settings.mjs: plan must be one of ${PLANS.join(", ")}`);
  if (plan) new CfnSubscription(stack, "Plan", { planFamily: "CloudFront", planTier: plan, usageLevel: "DEFAULT", resourceArns: [distribution.distributionArn, acl.attrArn] });
}

export function watchCost(stack, id, dollars, repository) {
  const topic = new sns.Topic(stack, "CostTopic", { topicName: `${id}-cost` });
  topic.addToResourcePolicy(
    new iam.PolicyStatement({
      actions: ["sns:Publish"],
      principals: ["budgets.amazonaws.com", "cloudwatch.amazonaws.com"].map((name) => new iam.ServicePrincipal(name)),
      resources: [topic.topicArn],
      conditions: { StringEquals: { "aws:SourceAccount": stack.account } },
    }),
  );
  const subscribers = [{ subscriptionType: "SNS", address: topic.topicArn }];
  const at = (notificationType, threshold) => ({ notification: { notificationType, threshold, thresholdType: "PERCENTAGE", comparisonOperator: "GREATER_THAN" }, subscribers });
  const budget = new budgets.CfnBudget(stack, "Budget", {
    budget: { budgetName: id, budgetType: "COST", timeUnit: "MONTHLY", budgetLimit: { amount: dollars, unit: "USD" } },
    notificationsWithSubscribers: [at("ACTUAL", 80), at("FORECASTED", 100)],
  });
  budget.node.addDependency(topic);
  const alarm = new cloudwatch.Alarm(stack, "CostAlarm", {
    alarmName: `${id}-cost`,
    // The part operation reads the end: a high bill is a cause of its own, and not a fault of the site.
    alarmDescription: `The charges of the account in this month are above monthlyDollars of site/settings.mjs. [cause ${id}-cost of ${repository}]`,
    metric: new cloudwatch.Metric({ namespace: "AWS/Billing", metricName: "EstimatedCharges", dimensionsMap: { Currency: "USD" }, statistic: "Maximum", period: Duration.hours(6) }),
    threshold: dollars,
    evaluationPeriods: 1,
    comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
  });
  alarm.addAlarmAction(new actions.SnsAction(topic));
}
