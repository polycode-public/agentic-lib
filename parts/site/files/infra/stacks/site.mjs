// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The site: CloudFront in front of a private bucket, and an API behind /api/ of the same address. Its values are in site/settings.mjs.
//
// The stack is in us-east-1 in each repository, because AWS keeps the firewall, the certificate and the billing figures of
// CloudFront there alone. The files themselves are served from each place of CloudFront.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CfnCondition, CfnOutput, CfnParameter, Duration, Fn, RemovalPolicy, Stack } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import { FunctionUrlOrigin, S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as route53 from "aws-cdk-lib/aws-route53";
import { CloudFrontTarget } from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import { checkHeaders, checkRefused, isAbsent } from "../../lib/site/checks.mjs";
import { copyFiles, emptyBucket, filesOf } from "../../lib/site/files.mjs";
import settings from "../../site/settings.mjs";
import { holdingPage } from "../lib/holding.mjs";
import { holdingCode, requestCode, responseCode } from "../lib/site-edge.mjs";
import { firewall, limitsApi, subscribe, watchCost } from "../lib/site-protection.mjs";
import { ask } from "../lib/proof.mjs";

export const REGION = "us-east-1";

// What a branch sends to the step that has the keys of AWS.
export const publishes = settings.files;

// A build can make the folder later than the test of the templates.
function keysOf({ files }) {
  const folder = fileURLToPath(new URL(`../../${files}`, import.meta.url));
  return existsSync(folder) ? filesOf(folder).map(({ key }) => key) : [];
}

function certificateOf(stack, { name, zone, zoneId, certificate }) {
  if (certificate) return { certificate: acm.Certificate.fromCertificateArn(stack, "Certificate", certificate) };
  if (!zone || !zoneId) throw new Error("site/settings.mjs: domain needs zone and zoneId, or certificate");
  const hostedZone = route53.HostedZone.fromHostedZoneAttributes(stack, "Zone", { zoneName: zone, hostedZoneId: zoneId });
  return { hostedZone, certificate: new acm.Certificate(stack, "Certificate", { domainName: name, validation: acm.CertificateValidation.fromDns(hostedZone) }) };
}

// `concurrency: "auto"`: the API keeps 5 of the quota when the account can give them. AWS lets a function keep what leaves 100 for the others:
// https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html. A new account has 10 in all, and there the quota itself is the limit.
const RESERVE = "ApiReserve";
const KEEPS = 5;
const isAuto = ({ concurrency = "auto" }) => concurrency === "auto";
export function choose(names, live, set = settings) {
  if (!isAuto(set)) return null;
  const found = live.quota(REGION, `${names.prefix}-site-api`);
  const keeps = found === null || found.free - KEEPS >= 100;
  const text = found === null
    ? `the quota of the account was not read, so the API keeps ${KEEPS} requests at once. When AWS refuses that, set \`concurrency: null\` in site/settings.mjs`
    : `the API keeps ${keeps ? `${KEEPS} of the ${found.quota} requests at once` : `no part of the ${found.quota} requests at once, because that is too few to divide`} of this account`;
  return { parameters: { [RESERVE]: String(keeps ? KEEPS : 0) }, text };
}

export function create(app, { id, env, names, values = {} }) {
  const set = { ...settings, ...values };
  if (!isAuto(set) && set.concurrency !== null && !Number.isInteger(set.concurrency)) throw new Error('site/settings.mjs: concurrency must be "auto", null or a whole number');
  const prod = names.stage === "prod";
  const stack = new Stack(app, id, { env: { ...env, region: REGION }, description: `${names.project}: the site, its API and what protects them` });

  const bucket = new s3.Bucket(stack, "Files", {
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
    encryption: s3.BucketEncryption.S3_MANAGED,
    enforceSSL: true,
    // Each file is in git, so the bucket goes with the stack.
    removalPolicy: RemovalPolicy.DESTROY,
  });

  const logGroup = new logs.LogGroup(stack, "ApiLog", { logGroupName: `/aws/lambda/${id}-api`, retention: prod ? set.logDays : 14, removalPolicy: RemovalPolicy.DESTROY });
  const role = new iam.Role(stack, "ApiRole", { assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"), description: `${id}: the API` });
  logGroup.grantWrite(role);
  const api = new lambda.Function(stack, "Api", {
    functionName: `${id}-api`,
    runtime: lambda.Runtime.NODEJS_24_X,
    architecture: lambda.Architecture.ARM_64,
    memorySize: 256,
    timeout: Duration.seconds(10),
    code: lambda.Code.fromAsset(fileURLToPath(new URL("../functions/site-api", import.meta.url))),
    handler: "index.handler",
    role,
    logGroup,
    // The throttle too: an address of a function takes ten times this number of requests in a second. AWS refuses it in an account whose quota is 10.
    reservedConcurrentExecutions: typeof set.concurrency === "number" ? set.concurrency : undefined,
  });
  if (isAuto(set)) {
    // The template is the same in each account, and the deploy gives the number.
    const reserve = new CfnParameter(stack, RESERVE, { type: "Number", default: KEEPS, minValue: 0, description: "The requests at once that the API keeps of the quota of the account. 0 keeps nothing" });
    const keeps = new CfnCondition(stack, "KeepsReserve", { expression: Fn.conditionNot(Fn.conditionEquals(reserve.valueAsString, "0")) });
    api.node.defaultChild.addPropertyOverride("ReservedConcurrentExecutions", { "Fn::If": [keeps.logicalId, { Ref: reserve.logicalId }, { Ref: "AWS::NoValue" }] });
  }
  // AWS refuses each request to this address that is not signed, and only this distribution may sign.
  const apiUrl = api.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.AWS_IAM });

  const edge = (name, eventType, code) => ({
    eventType,
    function: new cloudfront.Function(stack, name, { functionName: `${id}-${name.toLowerCase()}`, runtime: cloudfront.FunctionRuntime.JS_2_0, code: cloudfront.FunctionCode.fromInline(code) }),
  });
  const { VIEWER_REQUEST, VIEWER_RESPONSE } = cloudfront.FunctionEventType;
  const answer = edge("Response", VIEWER_RESPONSE, responseCode(set.sources));
  const held = names.holding && edge("Holding", VIEWER_REQUEST, holdingCode(holdingPage()));
  const common = { responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS };

  const domain = set.domain && certificateOf(stack, set.domain);
  const acl = prod ? firewall(stack, id, set) : undefined;
  const distribution = new cloudfront.Distribution(stack, "Distribution", {
    comment: id,
    defaultRootObject: "index.html",
    httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
    enableIpv6: set.ipv6 !== false,
    webAclId: acl?.attrArn,
    ...(domain && { domainNames: [set.domain.name], certificate: domain.certificate, minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021 }),
    defaultBehavior: {
      ...common,
      origin: S3BucketOrigin.withOriginAccessControl(bucket),
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      // It follows the cache-control of each file.
      cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      functionAssociations: [held || edge("Request", VIEWER_REQUEST, requestCode(set.keys ?? keysOf(set))), answer],
    },
    additionalBehaviors: {
      "/api/*": {
        ...common,
        origin: FunctionUrlOrigin.withOriginAccessControl(apiUrl),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        functionAssociations: held ? [held, answer] : [answer],
      },
    },
    // The bucket answers 403 for a file that is not there, because CloudFront may not list it.
    errorResponses: [{ httpStatus: 403, responseHttpStatus: 404, responsePagePath: "/404.html", ttl: Duration.seconds(10) }],
  });
  if (domain?.hostedZone) {
    const target = route53.RecordTarget.fromAlias(new CloudFrontTarget(distribution));
    for (const [name, Record] of [["Ipv4", route53.ARecord], ...(set.ipv6 === false ? [] : [["Ipv6", route53.AaaaRecord]])]) new Record(stack, name, { zone: domain.hostedZone, recordName: `${set.domain.name}.`, target });
  }

  // bin/deploy takes this role to copy the files. It can do nothing else.
  const publisher = new iam.Role(stack, "Publisher", { roleName: `${id}-publish`, assumedBy: new iam.ArnPrincipal(`arn:aws:iam::${env.account}:role/${names.project}-deploy`), description: `${id}: copies the files of the site` });
  publisher.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["s3:ListBucket"], resources: [bucket.bucketArn] }));
  publisher.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["s3:PutObject", "s3:DeleteObject"], resources: [bucket.arnForObjects("*")] }));

  if (prod) {
    subscribe(stack, { plan: set.plan, distribution, acl });
    watchCost(stack, id, set.monthlyDollars, names.repository);
  }

  for (const [name, value] of Object.entries({
    Url: `https://${distribution.distributionDomainName}`,
    ...(set.domain && { Domain: `https://${set.domain.name}` }),
    ApiUrl: apiUrl.url,
    BucketUrl: `https://${bucket.bucketRegionalDomainName}/index.html`,
    Bucket: bucket.bucketName,
    PublishRole: publisher.roleArn,
  })) new CfnOutput(stack, name, { value });
  return stack;
}

// The bucket is empty before the first copy, so this runs after `publish`.
export async function prove({ Url, ApiUrl, BucketUrl }) {
  await ask(`${Url}/api/health`);
  const wrong = [...(await checkHeaders(Url)), ...(await isAbsent(Url)), ...(await checkRefused(BucketUrl, "the bucket")), ...(await checkRefused(`${ApiUrl}api/health`, "the own address of the API"))];
  if (wrong.length > 0) throw new Error(`${Url}: ${wrong.join("; ")}`);
  return `${Url} serves the site with its headers, and the bucket and the API refuse a direct request`;
}

// A setting of an earlier version that a plan does not take is left out, and the deploy of prod says so.
export const unused = ({ plan, apiRequests }) =>
  (apiRequests ?? null) === null || limitsApi({ plan, apiRequests }) ? "" : `. apiRequests of site/settings.mjs is not used, because a plan of CloudFront takes one limit for each address: \`requests\` counts the requests to /api/ too`;

export const publish = async ({ Bucket, PublishRole }, { as, root, version, names }) =>
  `${await copyFiles({ bucket: Bucket, env: as(PublishRole), region: REGION, root, settings, version })}${names?.stage === "prod" ? unused(settings) : ""}`;

// CloudFormation does not delete a bucket that holds files.
export const empty = ({ Bucket, PublishRole }, { as }) => emptyBucket({ bucket: Bucket, env: as(PublishRole), region: REGION });
