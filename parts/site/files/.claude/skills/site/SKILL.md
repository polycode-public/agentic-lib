---
name: site
description: Put a site with an API on the public internet, safe and cheap (CloudFront, a private bucket, strict headers, a firewall with a limit for each visitor, an alarm on the cost), prove that the live one is safe, and give it a domain, backups or an account of its own. Invoke for "/site", "put the site online", "add a domain", "is the site safe", "the header scan", "a script or a form does not work on the live site", "what does the site cost".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# site

`aws-account` sets up the account, and `deploy` makes a version live and goes back. This skill is about the site itself. Its values are in `site/settings.mjs`.

## The first time

1. The account must be on the paid plan of AWS. The flat-rate plans of CloudFront are not for an account on the AWS Free Tier. With such an account, set `plan: null` and read "The cost" first.
2. The stack is in `us-east-1`, because AWS keeps the firewall and the certificate of CloudFront there alone. **With a browser alone,** use the skill `onboard`: its link also prepares that region. When the access is older than this part, use `bin/onboard --add-site`. **With a command line,** run `bin/site-setup --dry-run`, give the person the output, and after the yes run `bin/site-setup`.
3. In `deploy/settings.mjs`, set `address: { stack: "site", output: "Url" }`. In `behaviour/settings.js`, set `command: "bin/site serve"`. In `behaviour/accessibility/settings.js`, set `file: "site/public/accessibility.html"`, or the site does not serve the statement. That file is there with the part `accessibility`, whose checks then open each page of `site/public/`.
4. Put the files in `site/public/`. It needs `index.html` and `404.html`. Delete the example `hello` with the skill `aws-stack`.
5. Merge. The address is the output `Url` of the stack `<project>-site`. The first deploy takes some minutes.
6. The person gets the mail about the cost. Their address goes in no file of git. In a browser, `bin/onboard` gives the pages and the topic. On a command line, give them this command. In both, ask them to confirm the mail that comes:

   ```bash
   aws sns subscribe --profile <aws_profile> --region us-east-1 --topic-arn arn:aws:sns:us-east-1:<aws_account>:<project>-site-cost --protocol email --notification-endpoint <address>
   ```

7. The person switches on the billing alerts of the account, or the alarm gets no figures: Billing and Cost Management, **Billing preferences**, **Alert preferences**. The budget works without them.

## Write pages that work here

- **No script or style in the HTML.** The content security policy stops `<script>` with text in it, `style="..."` and `onclick="..."`. Put them in files. `bin/site serve` has the same policy, so the fault shows on this machine.
- **A form is sent by `api()` of `site/public/api.mjs`.** CloudFront signs the request and needs the hash of the body. A form that the browser sends by itself gets a refusal.
- **Another address** of a script, a picture or an API goes in `sources` of the settings, one address at a time.
- **The API** is `infra/functions/site-api/index.mjs`, at `/api/`. CloudFront has one error page for the whole address, so an answer 403 becomes `404.html` with the status 404, here and on the live site. So refuse with 401, 404 or 422. A refusal of the firewall, and a body with no hash, come to the program in the same way: read `response.ok` before the JSON.
- **The version.** `/version.txt` gives the commit that serves, because each deploy writes it as the last file. A `version.txt` of your own in `site/public/` takes its place.
- **A hash in the name.** `app.0a1b2c3d.js` is kept by a browser for a year. Any other file is asked for again, so a new page shows at once. A tool that writes another form of hash needs `hashed` in the settings.

## What protects it

| Part | Protection |
|---|---|
| Files | The bucket is closed to the public, and only this distribution reads it |
| API | AWS refuses a request to the own address of the function that this distribution did not sign. The quota of the account limits how many run at once, or `concurrency` does, and a function address takes ten times that number in a second |
| Visitors, in prod | `requests` in five minutes for each address, for the files and the API together, and three rule groups of AWS. With `plan: null`, `apiRequests` too |
| Cost, in prod | A budget and an alarm on `monthlyDollars`. They send a message and stop nothing |

- **The load of the API.** `concurrency: "auto"` keeps 5 requests at once for the API when the account can give them, which is a quota of 105 or more with no other reserve. So a flood of this API stops at 5 and takes nothing from the other functions. A new AWS account works on 10 at once in all its functions of a region, and no function can keep a part of that. There `auto` keeps nothing, and the quota is the limit. AWS raises it by itself as the account is used: https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html. The next deploy sees that and keeps the 5. Each deploy reads the quota and says which it is. When it cannot read it, it keeps 5, because that side costs the least. The person sees the quota at https://us-east-1.console.aws.amazon.com/servicequotas/home/services/lambda/quotas/L-B99A9384. A site that outgrows 5 gets a larger number.
- **The worst day of the API**, with the prices of `us-east-1` on 2027-01-02, answers of a tenth of a second and 256 MB. In prod the firewall lets one address send `requests` in five minutes, so 2000 are about 7 in a second. The budget sends a message and stops nothing. The rule group for the reputation of an address stops only those that AWS knows. The plan charges nothing for a flood.

  | The account | Dollars in a day at most | Addresses at their limit that fill it |
  |---|---|---|
  | One address alone, any account | 0.3 | 1 |
  | `auto`, quota 105 or more: 5 at once | 2.3 | 8 |
  | `auto`, quota 10: 10 at once | 4.6 | 15 |
  | `concurrency: null`, quota 1000 | 461 | 1500 |

  When it is full, the API answers a visitor with 429 and the files go on. 300 requests in five minutes from each of many addresses pass the firewall: 50 such addresses fill the 5, and 100 fill the 10.
- **Another stage** has no firewall, so there one address can fill it. The same numbers hold.
- On its own name, CloudFront sets the least TLS to 1.0, and nobody can change that. A browser of today uses 1.3. With a domain, the least is 1.2.
- No page of AWS says whether the limit for an address counts one IPv6 address or a whole /64. So a person with many IPv6 addresses may pass it. The plan charges nothing for more requests, and the quota or `concurrency` holds the cost of the API. To turn IPv6 off, put the line `ipv6: false,` in `site/settings.mjs`. Visitors who have IPv6 alone then cannot open the site.
- The rule group `AWSManagedRulesCommonRuleSet` refuses a body above 8 KB. A file that a person sends needs another way.

## Prove that the live one is safe

```bash
bin/site headers <Url>
bin/site direct <BucketUrl>
bin/site direct <ApiUrl>api/health
bin/site rate <Url>
```

The names in angle brackets are outputs of the stack. Each deploy does the first three by itself. `rate` sends the number of `requests` and a tenth more, and each one counts for the plan. Then it asks slowly for up to two minutes, because AWS WAF counts with a delay. It says how long the refusal took, and the firewall then refuses this machine for about five minutes. So ask before you run it, run it against this site alone, and run it once after a change to the firewall.

## The cost

For a site with little traffic, in US dollars for a month. Read on 2027-01-01:

| Way | Cost | Limit for each address | Managed rules | Who starts it |
|---|---|---|---|---|
| Plan Free of CloudFront, the one in use | 0, with 1 million requests and 100 GB | yes | yes, 5 rules in all | CloudFormation |
| AWS WAF by use, until 2027-01-31 | 10 for 5 rules, and 0.60 for each million requests | yes | yes | CloudFormation |
| AWS WAF by use, from 2027-02-01 | about 7.30, and 0.60 for each million requests | yes | yes | CloudFormation |
| Plan Pro of CloudFront | 15, with 10 million requests and 50 TB | yes | yes, 25 rules in all | A person approves it |

- The plans: https://aws.amazon.com/cloudfront/pricing/ and https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html. The firewall: https://aws.amazon.com/waf/pricing/.
- No plan charges for more traffic. Above its limit for some months, AWS can serve the site more slowly.
- An account has three plans Free. CloudFormation makes a paid plan and does not approve it: https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-pricingplanmanager-subscription.html. It also does not change the plan of a site that has one, so the person does that in CloudFront, and then the settings follow.
- The plans Free and Pro take no header policy and no cache policy of one's own. So `site-edge.mjs` in `infra/lib/` gives the headers.
- For a firewall by use, set `plan: null`. It takes the second limit `apiRequests`. AWS refused that limit with the plan Free on 2027-01-02. No page says that Pro or Business takes it, and nobody has tried, so no plan gets it here.
- The plan has no access log. The log of the API stays for `logDays`.

## A domain

The first address goes on working. Ask who holds the domain, then set `domain` in the settings:

1. **The DNS is in Route 53 of this account:** give `name`, `zone` and `zoneId`. The deploy makes the certificate and the records.
2. **The DNS is elsewhere:** the person asks for a certificate in ACM in `us-east-1` and adds the record that proves the domain. Give `name` and `certificate`. After the deploy they add a CNAME from the name to the CloudFront name.
3. In `deploy/settings.mjs`, `output: "Domain"` makes the smoke journey use it. Run `bin/site headers` on it. It also checks the least TLS.

## Options

- **Backups.** Set `backups: true`, and give each table the tag: `Tags.of(table).add("backup", "daily")`. It copies each day in the region of `aws_region`, keeps a copy for 35 days, and restores the newest copy of each table on the first day of a month. Copies and restores cost by size. Read the drill with `aws backup list-restore-jobs --profile <aws_profile> --region <aws_region>`. A drill says that a copy can be restored. Once a quarter, restore one by hand and read the rows with the person. The files of the site are in git and need no backup.
- **Drift.** `bin/site drift` names each resource that somebody changed by hand. It needs the person's sign-in, because the deploy role cannot read each kind of resource. To put it right, run `deploy.yml` by hand.
- **Several accounts.** A stage can have its own account, so a fault in ci cannot reach prod. Set `aws_account_ci` in `repositories.toml`, beside `aws_account`. With the profile of the ci account, run `AWS_PROFILE=<profile> DEPLOY_STAGE=ci bin/aws-setup`, then the same with `bin/site-setup`. It writes the variable `AWS_DEPLOY_ROLE_ARN_CI`, and the one of prod stays. For branches, the names are `aws_account_branches` and `AWS_DEPLOY_ROLE_ARN_BRANCHES`, with a stage such as `b-setup`.

## Take it away

CloudFormation does not delete a bucket that holds files. `bin/aws-remove` names each such bucket and stops. After the yes:

```bash
bin/site empty --confirm <Bucket>
```

Then use `aws-stack`, "Remove one stack", with the region `us-east-1`. A paid plan runs to the end of its month, and until then AWS keeps the distribution. The vault of the backups stays with its copies.
