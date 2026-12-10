---
id: terraform
title: Terraform and Infrastructure as Code
description: The Terraform questions DevOps, SRE and cloud interviews keep asking: the plan and apply workflow, state and remote backends, count versus for_each and variables, modules, managing environments, lifecycle rules, CI/CD with secrets and policy checks, and troubleshooting real failures.
facets: sre, cloud
---

## What is Terraform and how does it work? The workflow (init, plan, apply, destroy), providers, the dependency graph and how it compares with other tools
<!--
id: terraform-core-workflow
level: junior
tags: terraform, infrastructure as code, iac, providers, plan, apply, declarative, opentofu, ansible, cloudformation, dependency graph
minutes: 22
-->

> [!PROMPT]
> What is Terraform and what problem does it solve? Walk through `terraform init`, `plan`, `apply` and `destroy`, explain providers, resources, data sources and the dependency graph, and compare Terraform with Ansible, CloudFormation and Pulumi. What does "declarative" and "idempotent" mean here?

> [!HINT]
> - What does Terraform compare when it builds a plan?
> - How does it know to create the network before the server that lives in it?
> - What is the difference between provisioning infrastructure and configuring what runs on it?

> [!TLDR]
> Terraform is an infrastructure-as-code tool: you describe the desired infrastructure in HCL (HashiCorp Configuration Language) files, and Terraform makes real infrastructure match them through provider plugins that call cloud APIs. It is declarative (you state the end result, not the steps) and, because it compares the configuration with the recorded state and the real world and changes only the difference, repeated runs converge to the same result (idempotent). The workflow: `terraform init` downloads providers and modules and configures the backend; `terraform plan` shows what would be created, changed or destroyed without doing it; `terraform apply` executes the plan; `terraform destroy` removes everything the configuration manages. Terraform builds a dependency graph from references between resources (`aws_subnet.main.id` makes the subnet depend on the VPC), creates independent resources in parallel, and orders the rest. Compared with the alternatives: Ansible is procedural configuration management for what runs on machines; CloudFormation is AWS-only and managed by AWS; Pulumi uses general-purpose languages; Terraform is multi-cloud with the largest provider ecosystem, and OpenTofu is the open-source fork of it.

### A minimal configuration

```hcl
terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"          # allow 5.x, never 6.0 without a deliberate upgrade
    }
  }
}

provider "aws" {
  region = "ap-south-1"
}

resource "aws_s3_bucket" "logs" {
  bucket = "example-app-logs-1234"
  tags   = { Environment = "dev" }
}

resource "aws_s3_bucket_versioning" "logs" {
  bucket = aws_s3_bucket.logs.id   # reference: creates an implicit dependency on the bucket

  versioning_configuration {
    status = "Enabled"
  }
}

output "bucket_arn" {
  value = aws_s3_bucket.logs.arn
}
```

Building blocks: a **provider** is a plugin that knows how to talk to one API (AWS, Azure, GCP, Kubernetes, GitHub, Datadog); a **resource** is a managed object; a **data source** (`data "aws_ami" "latest" {...}`) reads existing information without managing it; **variables** are inputs, **outputs** are results, **locals** are named expressions; a **module** is a reusable group of resources.

### The workflow

1. `terraform init`: downloads the providers and modules, initializes the backend where state is stored, and writes a `.terraform.lock.hcl` file that pins provider versions and checksums (commit it).
2. `terraform fmt` and `terraform validate`: formatting and a syntax and type check that needs no cloud access.
3. `terraform plan`: reads the configuration, the state and the real resources (refreshing the state), and prints the actions: `+` create, `~` update in place, `-/+` replace (destroy and create), `-` destroy. `-out=plan.tfplan` saves the plan so that `apply` runs exactly what was reviewed.
4. `terraform apply`: runs the plan (asks for confirmation unless `-auto-approve`) and records the result in state.
5. `terraform destroy`: plans and applies the destruction of everything in the configuration.

The plan is the safety mechanism: review it for unexpected destroys or replacements, especially of databases and stateful resources.

### Declarative and idempotent

You write what should exist ("a bucket with versioning"), not how to create it. Terraform computes the difference between the desired state (configuration), the last known state (state file) and reality, and applies only that difference: running `apply` twice in a row does nothing the second time. Removing a resource from the configuration means destroying it, which is why plans deserve a careful read.

### The dependency graph

References between resources create **implicit dependencies**: Terraform builds a directed acyclic graph, creates resources in dependency order, runs independent ones in parallel (10 at a time by default, `-parallelism`), and destroys in reverse order. Use `depends_on` only for dependencies Terraform cannot see (an IAM policy that must exist before an application works, but is not referenced). `terraform graph` prints the graph. A cycle is an error.

### Terraform versus other tools

| Tool | Nature | Notes |
|---|---|---|
| Terraform / OpenTofu | Declarative provisioning, multi-cloud, state file | Plan before apply, huge provider ecosystem, HCL; Terraform is under the BSL license since 2023, OpenTofu is the Linux Foundation fork |
| CloudFormation | Declarative, AWS only, state held by AWS | Native, no state file to manage, change sets, rollback on failure; AWS-only and slower to support new features |
| Pulumi | Declarative engine with real languages (TypeScript, Python, Go) | Loops, functions and tests are natural; state in the Pulumi service or a backend |
| Ansible | Procedural/declarative configuration management over SSH, no state | Strong for configuring servers and software; weaker for tracking the lifecycle of cloud resources |
| Cloud-native (CDK, Bicep, Deployment Manager) | Cloud-specific abstractions | CDK synthesizes to CloudFormation |

A common division: Terraform creates the infrastructure (networks, clusters, databases, DNS, IAM), configuration management or containers and Kubernetes manifests handle what runs on it. Terraform's provisioners (`remote-exec`, `local-exec`) can run commands but HashiCorp calls them a last resort: prefer images built beforehand, user data, or configuration tools.

### Pitfalls

- Editing resources by hand in the cloud console (drift), so the next apply reverts or conflicts with the change.
- Applying without reading the plan, or `-auto-approve` on production without a reviewed saved plan.
- Not pinning provider and Terraform versions, so a new release changes behavior on the next run.
- Keeping state locally or in git instead of a remote backend (see the state question).
- Using provisioners for configuration management.
- One huge configuration for everything, with slow plans and a large blast radius.

### Follow-ups

- **"What does `terraform plan` actually do?"** Refresh the state from the real infrastructure (unless `-refresh=false`), compare with the configuration, and compute the diff of actions; it makes no changes.
- **"What is the lock file for?"** It records the exact provider versions and hashes chosen at `init`, making runs reproducible across machines and CI.
- **"Terraform or OpenTofu?"** Compatible for most configurations at the time of the fork; OpenTofu adds some features of its own. Check the versions you use.

### References

- [Terraform documentation: Introduction](https://developer.hashicorp.com/terraform/intro)
- [Terraform documentation: The core Terraform workflow](https://developer.hashicorp.com/terraform/intro/core-workflow)
- [OpenTofu documentation](https://opentofu.org/docs/)

Commonly asked in DevOps, SRE and cloud interviews (compiled from the standard topics, not from one write-up). I could not install Terraform or OpenTofu in this environment (downloads are blocked), so nothing here was applied to a real cloud account: the HCL was checked for syntax with `python-hcl2`, and the behavior described comes from the HashiCorp documentation.

## Terraform state: what it stores, remote backends and locking, drift, importing, moving resources and recovering from a broken state
<!--
id: terraform-state-backends
level: senior
tags: terraform, state, remote backend, s3, state locking, drift, import, state mv, sensitive data, workspaces, terraform_remote_state
minutes: 30
-->

> [!PROMPT]
> What is the Terraform state file and why does Terraform need it? Where should it be stored for a team, how does locking work, what sensitive data does it contain, what is drift and how do you handle it, and how do you bring existing resources under Terraform, rename or move resources without destroying them, and recover when the state is wrong or locked?

> [!HINT]
> - If Terraform only had the configuration and the cloud, what could it not know?
> - Two engineers run `apply` at the same time. What should prevent damage?
> - A resource was renamed in the code. What does Terraform think happened?

> [!TLDR]
> State is Terraform's record of the resources it manages: it maps each address in your configuration (`aws_instance.web`) to a real object id, and stores attributes and dependencies, so Terraform can plan the difference, destroy what you removed and look up values without scanning the cloud. For a team it must live in a remote backend (S3 with encryption and versioning, Azure Storage, GCS, Terraform Cloud) with locking, so two applies cannot run at once and everyone sees the same state; never commit it to git. State can contain secrets in plain text (database passwords, keys), so restrict and encrypt access to it. Drift is when real infrastructure differs from state (a manual console change): `terraform plan` shows it, and you either apply to revert it or update the code to match. Use `import` (or an `import` block) to adopt existing resources, `moved` blocks (or `terraform state mv`) to rename or restructure without destroying anything, `terraform state rm` to stop managing a resource without deleting it, and `force-unlock` only when you are sure no run is active. Keep state small and split by blast radius.

### What is in state, and why

State is a JSON document: for each resource it holds the address, provider, the real id and all attributes the provider returned, plus the dependency information and outputs. Terraform needs it because the configuration alone cannot say which real object belongs to `aws_instance.web` (names and tags are not identity), what existed before so that deleted code means a destroy, or what values (generated ids, IPs) other resources reference. It also caches attributes to make plans fast.

Consequences: lose the state and Terraform thinks nothing exists and will try to create everything again (duplicates or "already exists" errors); corrupt or stale state gives wrong plans; and since attributes are stored in clear text, **state contains secrets** (a generated database password, a private key). Treat it as sensitive: encrypted at rest, tight access control, never in a repository, and avoid putting secrets in resources that Terraform manages when you can generate or fetch them elsewhere (secrets managers, ephemeral values in newer versions).

### Remote backends and locking

A remote backend stores state centrally and usually supports **locking** so that concurrent runs cannot corrupt it. A common AWS setup:

```hcl
terraform {
  backend "s3" {
    bucket       = "acme-terraform-state"
    key          = "prod/network/terraform.tfstate"   # one state file per stack
    region       = "ap-south-1"
    encrypt      = true
    use_lockfile = true      # S3-native locking (Terraform 1.10 and later)
    # older setups lock with a DynamoDB table instead: dynamodb_table = "terraform-locks"
  }
}
```

Enable bucket versioning (to recover older states), encryption, block public access, and restrict who can read or write the bucket. While a plan or apply holds the lock, another run fails with a "state locked" error showing who holds it, rather than overwriting. Terraform Cloud and similar platforms add remote execution, run history, access control and policy checks. Backend settings cannot use variables (the backend is read before variables), so teams pass them with `-backend-config` files or partial configuration.

A stack's outputs can be shared with another stack through `terraform_remote_state` or, more loosely coupled, through data sources that look the resources up (by tag or name), or a parameter store.

### Drift

Drift is a difference between state and reality: someone resized an instance in the console, an autoscaler changed a count, a security group rule was added by hand. `terraform plan` refreshes and shows the difference; `terraform plan -refresh-only` (and `apply -refresh-only`) shows or records only the drift without changing infrastructure. Decide per case: apply to revert the manual change (the usual meaning of infrastructure as code), update the configuration to adopt the change, or tell Terraform to ignore a field that something else legitimately manages (`lifecycle { ignore_changes = [desired_capacity] }`). Prevent drift with restricted console permissions, change through pipelines only, and scheduled plans that alert on any difference.

### Adopting, renaming and removing

```hcl
# Adopt an existing bucket into state (Terraform 1.5 and later); `terraform plan` shows the import, `apply` records it.
import {
  to = aws_s3_bucket.legacy
  id = "existing-bucket-name"
}

# Rename or move a resource in code without destroying it (Terraform 1.1 and later).
moved {
  from = aws_instance.web
  to   = aws_instance.app
}

# Stop managing a resource without deleting it (Terraform 1.7 and later).
removed {
  from = aws_s3_bucket.old

  lifecycle {
    destroy = false
  }
}
```

The same operations exist as commands: `terraform import ADDRESS ID` (older, still common in interviews), `terraform state mv OLD NEW`, `terraform state rm ADDRESS`, `terraform state list` and `terraform state show ADDRESS`. Prefer the declarative blocks because they go through code review and plan. For an import you also have to write the resource block (newer versions can generate a starting point with `terraform plan -generate-config-out=generated.tf`), and then run `plan` until it shows no changes, adjusting arguments to match.

If you rename a resource in code without `moved`, Terraform sees the old address missing (destroy) and a new address (create): for a database or bucket that is data loss. Always read the plan after refactoring.

### Recovery scenarios

- **State locked after a crash:** confirm that no run is active (CI, a colleague), then `terraform force-unlock LOCK_ID`. Forcing an unlock while a run is active risks corruption.
- **State out of sync because a resource was deleted by hand:** `plan` will propose recreating it, which is usually what you want; if you do not want it, remove it from the code or `state rm` it.
- **State corrupted or lost:** restore the previous version from the versioned bucket (`terraform state pull` shows the current one, `state push` uploads one, with care), or rebuild by importing every resource.
- **Partial apply failure:** Terraform records what was created before the error; fix the cause and run `apply` again. It does not roll back.
- **Secrets leaked in state:** rotate them (the state is not a safe place to retract a secret from), and move the secret handling out of Terraform-managed attributes.

### Structuring state

One state per stack, split by lifecycle and blast radius (network, shared services, each application, per environment), so that a mistake affects a small area, plans stay fast, and teams do not block each other with locks. Do not put everything in one root module with one state. Wire stacks together through outputs, data sources or a registry of values, and run them in dependency order in your pipeline.

### Pitfalls

- Local state on a laptop, or state committed to git.
- Sharing one state file between environments, or between teams, with no ownership.
- Editing the state JSON by hand (use the `state` subcommands) or running `force-unlock` casually.
- Forgetting that state holds secrets and giving broad read access to it.
- Renaming without `moved`, importing without checking the plan afterward.
- Letting a pipeline and humans both apply, so state and reality disagree.

### Follow-ups

- **"What is the difference between `terraform refresh` and `plan -refresh-only`?"** The old `refresh` command updated state blindly; `-refresh-only` shows the proposed state update and asks for approval, so it is the safer form.
- **"Why not store state in git?"** No locking, secrets in history, merge conflicts on a machine-generated file.
- **"What does `terraform_remote_state` cost you?"** It gives the consumer read access to the entire producer state, including secrets; prefer targeted data sources or explicit outputs through another channel.

### References

- [Terraform documentation: State](https://developer.hashicorp.com/terraform/language/state)
- [Terraform documentation: Backend configuration: S3](https://developer.hashicorp.com/terraform/language/backend/s3)
- [Terraform documentation: Refactoring (moved blocks)](https://developer.hashicorp.com/terraform/language/modules/develop/refactoring)
- [Terraform documentation: Import](https://developer.hashicorp.com/terraform/language/import)

Commonly asked in DevOps, SRE and cloud interviews (compiled from the standard topics). I could not install Terraform or OpenTofu here, so none of the commands were executed against a real backend; the HCL blocks were checked for syntax with `python-hcl2`, and version numbers and behavior are from the HashiCorp documentation (check the version you run, because backend options such as `use_lockfile` and blocks such as `removed` arrived in specific releases).

## Terraform count versus for_each, plus variables, locals, conditionals, dynamic blocks and data sources
<!--
id: terraform-count-for-each-variables
level: senior
tags: terraform, count, for_each, variables, locals, outputs, dynamic block, conditional, data source, validation, sensitive, tfvars
minutes: 30
-->

> [!PROMPT]
> Explain `count` and `for_each` and when to use each, and show what goes wrong when you remove an item from the middle of a list used with `count`. Cover input variables (types, defaults, validation, sensitive, precedence of the ways to set them), locals, outputs, conditional resources, `dynamic` blocks and data sources.

> [!HINT]
> - What identifies each instance created by `count`? What identifies each created by `for_each`?
> - A list of three names is used with `count`, and the first name is deleted. What does Terraform compare?
> - What is the difference between a variable and a local value?

> [!TLDR]
> `count` creates N instances addressed by index (`aws_instance.web[0]`, `[1]`); `for_each` creates one instance per key of a map or set of strings, addressed by key (`aws_instance.web["api"]`). Because identity is the index with `count`, removing an item from the middle of a list shifts every later index, so Terraform plans to modify or destroy and recreate everything after it; with `for_each` only the removed key is destroyed. Use `count` for "N identical copies" and for an on/off switch (`count = var.enabled ? 1 : 0`), and `for_each` for anything that has distinct identities. Variables are inputs with a type, default, description, validation rules and `sensitive`; they can be set by defaults, `TF_VAR_name` environment variables, `terraform.tfvars`, `*.auto.tfvars`, and `-var-file` and `-var` on the command line, where later sources win and the command line has the last word. Locals name computed expressions, outputs expose results, `dynamic` blocks generate repeated nested blocks from a collection, and data sources read existing objects. `for_each` keys must be known at plan time, which is the common source of "value depends on resource attributes that cannot be determined until apply".

### count versus for_each, and why the index matters

```hcl
variable "names" {
  type    = list(string)
  default = ["alpha", "beta", "gamma"]
}

# count: instances are aws_iam_user.by_count[0], [1], [2]
resource "aws_iam_user" "by_count" {
  count = length(var.names)
  name  = var.names[count.index]
}

# for_each: instances are aws_iam_user.by_key["alpha"], ["beta"], ["gamma"]
resource "aws_iam_user" "by_key" {
  for_each = toset(var.names)
  name     = each.value
}
```

Remove `"alpha"` from the list. With `count`, the item at index 0 is now `beta`: Terraform sees `[0]` changing from alpha to beta, `[1]` from beta to gamma, and `[2]` disappearing, so it renames or replaces two users and destroys one, though only one user was meant to go. With `for_each`, the keys `beta` and `gamma` are unchanged and only `by_key["alpha"]` is destroyed. The following model shows the address logic (this mirrors how Terraform compares addresses, not its code):

```ts
// Plan = what happens to each address when the list changes. `count` addresses are positions; `for_each` addresses are values.
function planCount(before: string[], after: string[]) {
  const actions: string[] = [];
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    if (i >= after.length) actions.push(`destroy [${i}]`);
    else if (i >= before.length) actions.push(`create [${i}]`);
    else if (before[i] !== after[i]) actions.push(`change [${i}]: ${before[i]} -> ${after[i]}`);
  }
  return actions;
}

function planForEach(before: string[], after: string[]) {
  const actions: string[] = [];
  for (const k of before) if (!after.includes(k)) actions.push(`destroy ["${k}"]`);
  for (const k of after) if (!before.includes(k)) actions.push(`create ["${k}"]`);
  return actions;
}
```

Running both on `["alpha","beta","gamma"]` becoming `["beta","gamma"]` gives three actions for `count` (two changes and a destroy) and one action for `for_each` (destroy `"alpha"`). For resources where a change means replacement (servers, databases), the `count` version is destructive.

Guidance: use `for_each` over a map or set whenever the items have names or are added and removed independently; use `count` for identical anonymous copies or the on/off switch; never use `count` over a list that people reorder or edit in the middle. `for_each` requires a map or a set of strings (convert a list with `toset()`, which also removes duplicates; for a list of objects build a map keyed by a unique field), and the keys must be known during planning: you cannot use values that depend on resources not yet created as keys.

### Conditional resources and expressions

```hcl
variable "enable_monitoring" {
  type    = bool
  default = false
}

resource "aws_cloudwatch_dashboard" "main" {
  count          = var.enable_monitoring ? 1 : 0     # the on/off idiom
  dashboard_name = "main"
  dashboard_body = jsonencode({ widgets = [] })
}

output "dashboard_name" {
  value = one(aws_cloudwatch_dashboard.main[*].dashboard_name)   # null when the count is 0
}

locals {
  env_suffix = terraform.workspace == "prod" ? "" : "-${terraform.workspace}"
  tags       = merge(var.common_tags, { ManagedBy = "terraform" })
}
```

`[*]` (the splat) collects an attribute across instances, and `one()` turns a list of zero or one elements into a single value or null. Other frequent functions: `merge`, `lookup`, `try`, `coalesce`, `format`, `join`, `split`, `concat`, `flatten`, `cidrsubnet`, `jsonencode`, and `for` expressions (`{ for k, v in var.map : k => upper(v) }`).

### Variables

```hcl
variable "instance_type" {
  type        = string
  description = "EC2 instance type"
  default     = "t3.micro"

  validation {
    condition     = contains(["t3.micro", "t3.small", "t3.medium"], var.instance_type)
    error_message = "Use t3.micro, t3.small or t3.medium."
  }
}

variable "db_password" {
  type      = string
  sensitive = true       # hidden in plan and apply output (but still stored in state)
}
```

Types: `string`, `number`, `bool`, `list(...)`, `set(...)`, `map(...)`, `object({...})`, `tuple`, `any`. A variable without a default is required (Terraform prompts or fails in CI). Ways to set them: the environment variables `TF_VAR_name`, a `terraform.tfvars` or `*.auto.tfvars` file, `-var-file=prod.tfvars` and `-var="name=value"`; Terraform applies them in that order and later sources override earlier ones, so the command line wins. **Locals** are internal named expressions (they do not take input from outside), **outputs** return values from a module or root (`sensitive = true` hides them in the CLI output only).

### Dynamic blocks and data sources

```hcl
variable "ingress_ports" {
  type    = list(number)
  default = [80, 443]
}

resource "aws_security_group" "web" {
  name = "web"

  dynamic "ingress" {                      # one ingress block per port
    for_each = var.ingress_ports
    content {
      from_port   = ingress.value
      to_port     = ingress.value
      protocol    = "tcp"
      cidr_blocks = ["0.0.0.0/0"]
    }
  }
}

data "aws_ami" "ubuntu" {                  # read, do not manage
  most_recent = true
  owners      = ["099720109477"]
  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd/ubuntu-jammy-22.04-amd64-server-*"]
  }
}
```

Use `dynamic` blocks sparingly: they hide the structure, so use them when the number of nested blocks truly varies. Data sources fetch information (the latest AMI, an existing VPC, the current account id, a secret) so you do not hardcode it; they are read at plan time when their arguments are known, otherwise at apply time.

### Pitfalls

- `count` over a list that changes in the middle (destroying and recreating resources by accident).
- `for_each` keys that depend on values unknown until apply (a resource id as a key).
- Secrets in `.tfvars` committed to git, or assuming `sensitive` encrypts anything (it only hides output; state still holds the value).
- Overusing `count` and conditionals so a module becomes a maze of ternaries.
- Hardcoding AMI ids, account ids and zone names instead of data sources and variables.
- Using `any` for every variable type and losing validation.

### Follow-ups

- **"How do you convert a resource from `count` to `for_each`?"** Use `moved` blocks (or `terraform state mv`) to map `[0]` to `["alpha"]`, and so on, then check that `plan` shows no changes.
- **"Variable or local?"** A variable is an input the caller can set; a local is a computed value you reuse inside the module.
- **"How do you loop over nested structures?"** `flatten` plus a `for` expression to build a map keyed by a unique string, then `for_each` over it.

### References

- [Terraform documentation: The count meta-argument](https://developer.hashicorp.com/terraform/language/meta-arguments/count)
- [Terraform documentation: The for_each meta-argument](https://developer.hashicorp.com/terraform/language/meta-arguments/for_each)
- [Terraform documentation: Input variables](https://developer.hashicorp.com/terraform/language/values/variables)
- [Terraform documentation: Dynamic blocks](https://developer.hashicorp.com/terraform/language/expressions/dynamic-blocks)

Commonly asked in DevOps, SRE and cloud interviews (compiled from the standard topics). I did not run Terraform (no binary could be installed here); the HCL was checked for syntax with `python-hcl2`. The TypeScript model of address comparison was type-checked and run on 3,000 random list edits: for `count`, removing item `i` from a list of `n` items always produced `n - 1 - i` changes plus one destroy, and for `for_each` exactly one destroy, which matches the behavior the documentation describes.

## Terraform modules: structure, inputs and outputs, versioning, composition and how to design a reusable module
<!--
id: terraform-modules
level: senior
tags: terraform, modules, module design, registry, versioning, composition, root module, child module, outputs, reuse
minutes: 26
-->

> [!PROMPT]
> What is a Terraform module and why use one? Show the structure of a good module, how a root module calls it with inputs and reads its outputs, how you version and publish modules, and what makes a module well designed (or badly designed). What are the problems with a module that is too flexible or too thin?

> [!HINT]
> - Which files make up a module, and what is the "root module"?
> - How does a caller pin a module to a version?
> - Should a module create its own provider configuration?

> [!TLDR]
> A module is a directory of Terraform files that you call from another configuration to create a reusable group of resources; every configuration is itself a module (the root module) that calls child modules with input variables and reads their outputs. A good module has a clear, small interface (a few typed, validated variables with sensible defaults and descriptions), outputs for what callers need (ids, ARNs, endpoints), secure defaults, no provider blocks inside (providers are configured by the caller and passed in), pinned versions of the module and of the providers, and documentation and an example. Source modules from the public registry, git or a private registry, and pin them with a version constraint or a git tag, so a change is deliberate. Prefer small, composable modules that model a concept (a VPC, a service, a database) over giant do-everything modules or one-resource wrappers that add nothing; compose them in the root module, and use `for_each` on module calls to create several instances.

### Structure

```text
modules/web-service/
  main.tf         resources
  variables.tf    inputs
  outputs.tf      outputs
  versions.tf     required_version and required_providers
  README.md       what it does, inputs and outputs, an example
  examples/       a working example (also used as a test)
```

```hcl
# modules/web-service/variables.tf
variable "name" {
  type        = string
  description = "Service name, used in resource names"
}

variable "instance_count" {
  type        = number
  description = "Number of instances"
  default     = 2

  validation {
    condition     = var.instance_count >= 1
    error_message = "instance_count must be at least 1."
  }
}

variable "subnet_ids" {
  type        = list(string)
  description = "Subnets to place the instances in"
}

# modules/web-service/outputs.tf
output "security_group_id" {
  description = "Security group of the service, so callers can allow access to it"
  value       = aws_security_group.this.id
}
```

### Calling a module

```hcl
module "web" {
  source  = "git::https://github.com/acme/terraform-modules.git//web-service?ref=v1.4.0"   # pinned to a tag
  name    = "checkout"
  subnet_ids = module.network.private_subnet_ids      # wiring one module's output into another's input
}

module "db" {
  source  = "terraform-aws-modules/rds/aws"
  version = "~> 6.0"                                   # registry modules use `version`
  # ...
}

# One module call, several instances
module "worker" {
  for_each = toset(["email", "billing"])
  source   = "./modules/web-service"
  name     = each.key
  subnet_ids = module.network.private_subnet_ids
}

output "web_sg" {
  value = module.web.security_group_id               # only declared outputs are visible to the caller
}
```

Resources inside a module have addresses like `module.web.aws_instance.this[0]`. A caller cannot see a child's internals except through outputs, which gives encapsulation and a stable interface. `terraform init` downloads the modules (`.terraform/modules`), and `terraform get` refreshes them.

### Versioning and sources

- **Registry modules:** `source = "namespace/name/provider"` with a `version` constraint (`~> 6.0` means any 6.x). Pin an exact or tightly bounded version in production and upgrade through a pull request that shows the plan.
- **Git:** `?ref=v1.4.0` (a tag) or a commit hash; avoid a moving branch.
- **Local paths** (`./modules/x`) are fine inside one repository but have no versions: all callers move together, which suits a monorepo and hurts when many teams share the module.
- Follow semantic versioning in your own modules: removing or renaming a variable, an output or a resource (which could destroy it) is a breaking change; use `moved` blocks inside the module to keep resource addresses stable across refactors.

### Designing a good module

- **Model a concept with a small interface:** a `vpc` module takes a CIDR and a few options, not 60 flags. Every variable you add is a commitment.
- **Secure and sensible defaults:** encryption on, public access off, deletion protection for stateful resources.
- **Typed and validated inputs,** descriptions on every variable and output, and objects instead of long lists of loosely related variables when they belong together.
- **Do not configure providers inside** a reusable module: put `required_providers` in it, but let the root module configure the provider (region, credentials, aliases) and pass aliases through the `providers` argument, so the module works with several accounts and regions and can be removed cleanly.
- **Outputs for what callers need:** ids, ARNs, endpoints, security group ids; do not output secrets without `sensitive = true`.
- **Compose, do not nest deeply:** the root module wires together a handful of modules; a module that calls a module that calls a module hides the dependency graph.
- **No hidden global state:** no hardcoded account ids, regions or names; take them as inputs or look them up with data sources.
- **Test it:** `terraform validate`, `terraform test` (native tests since 1.6, with `command = plan` or `apply`), static checks (`tflint`, `checkov`, `trivy`), and an example directory applied in a sandbox account by CI.

### When modules go wrong

A module that exposes every possible argument of every resource ("the do-everything module") becomes a worse copy of the provider documentation, and changes in it break unrelated callers. A module that wraps a single resource without adding policy or defaults adds indirection and no value. A module that creates resources that callers also manage separately fights over ownership. Prefer a few opinionated modules that encode your organization's standards (tagging, encryption, naming, logging) and let teams escape through a small set of options.

### Pitfalls

- An unpinned module source, so a new upstream commit changes your infrastructure on the next apply.
- Provider blocks inside child modules (hard to remove or reuse; Terraform warns about it).
- Renaming resources inside a module without `moved`, destroying them for every caller.
- Outputs that leak secrets, or inputs that accept anything (`type = any`).
- Copy-pasting a module per environment instead of calling it with different inputs.
- Passing dozens of values through several module layers instead of a clear object or a data lookup.

### Follow-ups

- **"Module versus workspace versus separate directories?"** A module is code reuse; workspaces and directories decide how many separate states you create from the same code (see the environments question).
- **"How do you share modules in a company?"** A private registry (Terraform Cloud, Artifactory, a git repository with tags) with a README, examples, changelog and an owner team.
- **"What does `depends_on` do on a module call?"** It makes everything in the module wait for the listed dependency; use it sparingly because it makes the graph coarse.

### References

- [Terraform documentation: Modules](https://developer.hashicorp.com/terraform/language/modules)
- [Terraform documentation: Module sources](https://developer.hashicorp.com/terraform/language/modules/sources)
- [Terraform documentation: Tests](https://developer.hashicorp.com/terraform/language/tests)

Commonly asked in DevOps, SRE and cloud interviews (compiled from the standard topics). I did not run Terraform (no binary could be installed here); the HCL was checked for syntax with `python-hcl2`, and the module behavior described comes from the HashiCorp documentation.

## Managing dev, staging and production in Terraform: workspaces versus directories versus Terragrunt, and keeping environments consistent
<!--
id: terraform-environments-workspaces
level: senior
tags: terraform, environments, workspaces, terragrunt, tfvars, state isolation, multi-account, blast radius, directory layout
minutes: 24
-->

> [!PROMPT]
> How do you manage several environments (dev, staging, prod) with Terraform? Compare workspaces, separate directories or repositories per environment, and tools such as Terragrunt. How do you keep environments consistent but different where they need to be, isolate state and credentials, and limit the blast radius of a mistake?

> [!HINT]
> - What is a workspace, exactly, and what does it not isolate besides state?
> - Which approach makes it hardest to run a prod change by accident?
> - How do you avoid copy-pasting the same code for each environment?

> [!TLDR]
> There are three common patterns. **Workspaces** keep one configuration and create one state per workspace (`terraform workspace new prod`), with `terraform.workspace` available to vary names and sizes; they are quick, but all workspaces share the same code and backend and credentials, the current workspace is invisible state in your shell, and it is easy to apply to the wrong one, so they suit short-lived copies (feature environments), not production isolation. **Directories (or repositories) per environment** (`envs/dev`, `envs/prod`) each with its own backend and tfvars call shared modules with different inputs: explicit, easy to review, and can use separate accounts and credentials, at the price of some repetition. **Terragrunt** (or a similar wrapper) generates backend and provider configuration and keeps the per-environment files DRY. In all cases: separate state per environment, ideally separate cloud accounts or subscriptions, least-privilege credentials per environment, the same module versions promoted dev to staging to prod through pull requests and plans, and small stacks to keep the blast radius small.

### The goals

An environment layout should give: isolation (a bad dev change cannot touch prod: separate state and separate credentials), consistency (prod is the same code as staging, with different parameters), safe promotion (a change is tested in lower environments first) and small blast radius (one mistake affects one stack).

### Workspaces

```hcl
locals {
  instance_type = {
    dev  = "t3.small"
    prod = "m5.large"
  }[terraform.workspace]
}

resource "aws_instance" "app" {
  instance_type = local.instance_type
  tags          = { Environment = terraform.workspace }
}
```

`terraform workspace new dev`, `workspace select prod`, `workspace list`, `workspace show`. Each workspace has its own state under the same backend (in S3 under an `env:/<name>/` prefix). Strengths: no duplication, quick to spin up a copy. Weaknesses: the code is the same for all, so any difference becomes a conditional; the active workspace is hidden state, so `terraform apply` in the wrong terminal tab hits production; the backend, provider credentials and access control are shared, so everyone who can touch dev can touch prod; and the lookup above fails with an unfamiliar workspace name. HashiCorp's guidance is that workspaces are not a way to model separate deployment environments with different credentials; they fit temporary parallel copies of the same infrastructure.

### Directories per environment

```text
infrastructure/
  modules/                 # reusable code, versioned
    network/  service/  database/
  envs/
    dev/
      main.tf              # calls the modules
      backend.tf           # bucket in the dev account
      terraform.tfvars
    staging/
    prod/
      main.tf
      backend.tf           # bucket in the prod account, stricter access
      terraform.tfvars
```

```hcl
# envs/prod/main.tf
module "service" {
  source         = "../../modules/service"     # or a versioned git source
  name           = "checkout"
  instance_type  = "m5.large"
  instance_count = 6
  deletion_protection = true
}
```

Each environment is its own root module with its own state and backend, and can run in a separate account, with a separate pipeline and approval rules. Differences are explicit values, not conditionals. The cost is repetition (the same `main.tf` in three places), mitigated by keeping logic in modules and the environment files thin, and by versioning modules so that prod pins a version that has already run in staging.

### Terragrunt and other wrappers

Terragrunt (an open-source wrapper) generates the repeated backend and provider blocks from one parent file, passes inputs per environment, runs several stacks with `run-all` in dependency order and declares dependencies between stacks. It removes boilerplate in large estates, at the cost of another tool and concepts for the team to learn. Alternatives: Managed platforms (Terraform Cloud, Spacelift, env0) or Atlantis with workspaces mapped to environments and variable sets, and `terraform test` plus CI matrices. Choose the simplest option that your team can operate; for a few environments, directories plus modules is enough.

### Practices that matter more than the layout

- **Separate accounts or subscriptions** for prod and non-prod, and CI roles per environment with least privilege (the dev pipeline cannot assume the prod role).
- **Same code, promoted:** a change merges, applies to dev, then staging, then prod, with the plan reviewed at each step. Pin module versions per environment and move them forward deliberately.
- **Small stacks:** network, data and application layers in separate states; apply the stable lower layers rarely and the application layer often.
- **Protect stateful resources:** `deletion_protection`, `prevent_destroy`, backups and versioning, especially in prod.
- **No manual changes:** read-only console access in prod and drift detection through a scheduled plan.
- **Naming and tagging** include the environment, so a resource is never ambiguous in a console.

### Pitfalls

- One state file for all environments, or workspaces used as the only guard for production.
- Copy-pasted resource code per environment that slowly diverges until staging no longer resembles prod.
- Running `apply` on the wrong directory or workspace: show the environment in the shell prompt, require a pipeline for prod, and put the account id in the provider block with `allowed_account_ids`.
- Shared credentials with admin rights everywhere.
- Different module versions per environment with no promotion process, so prod runs old code nobody remembers.

### Follow-ups

- **"How do you stop apply to the wrong account?"** `allowed_account_ids` in the provider block, separate credentials per environment and pipeline-only applies for prod.
- **"How do you roll out a module change safely?"** Release a new version, update dev's pin and apply, then staging, then prod, reading each plan.
- **"How do you handle environment differences such as size?"** Variables set per environment in a tfvars file or in the calling code, never conditionals on environment names inside a module.

### References

- [Terraform documentation: Workspaces](https://developer.hashicorp.com/terraform/language/state/workspaces)
- [Terragrunt documentation](https://terragrunt.gruntwork.io/docs/)
- [Terraform documentation: Provider configuration (allowed_account_ids is an AWS provider argument)](https://developer.hashicorp.com/terraform/language/providers/configuration)

Commonly asked in DevOps, SRE and cloud interviews (compiled from the standard topics). I did not run Terraform or Terragrunt (neither could be installed here); the HCL was checked for syntax with `python-hcl2`, and the guidance comes from the HashiCorp and Terragrunt documentation.

## Terraform lifecycle rules and safe changes: prevent_destroy, create_before_destroy, ignore_changes, replacing resources and depends_on
<!--
id: terraform-lifecycle-safe-changes
level: senior
tags: terraform, lifecycle, prevent_destroy, create_before_destroy, ignore_changes, replace, taint, depends_on, provisioners, zero downtime, immutable infrastructure
minutes: 26
-->

> [!PROMPT]
> What does the `lifecycle` block do in Terraform? Explain `create_before_destroy`, `prevent_destroy`, `ignore_changes`, `replace_triggered_by` and preconditions, when Terraform replaces rather than updates a resource, how to force a replacement (`-replace`, formerly `taint`), when to use `depends_on`, and why provisioners are a last resort.

> [!HINT]
> - Some arguments cannot be changed on a live resource. What does Terraform do when you change one?
> - What happens during a replacement if the name must be unique?
> - An autoscaler changes `desired_capacity` outside Terraform. How do you stop Terraform reverting it?

> [!TLDR]
> Terraform updates a resource in place when the provider can change the argument, and replaces it (destroy then create, shown as `-/+` in the plan) when the argument is immutable ("forces replacement"). The `lifecycle` block adjusts this: `create_before_destroy = true` builds the new object before deleting the old one (zero-downtime replacements; names and unique values must not clash, and dependents are handled in reverse), `prevent_destroy = true` makes any plan that would destroy the resource fail (a guard for databases and state buckets, not a substitute for backups and permissions), `ignore_changes = [attr]` makes Terraform ignore differences that another system legitimately manages (autoscaling capacity, tags added by a platform), `replace_triggered_by` replaces a resource when another changes, and `precondition` and `postcondition` blocks check assumptions. Force a replacement of one resource with `terraform apply -replace=ADDRESS` (the modern form of `terraform taint`). Rely on implicit dependencies from references and use `depends_on` only for hidden ones. Provisioners (`local-exec`, `remote-exec`) are a last resort because they are outside the declarative model and not part of plans.

### In-place update versus replacement

Each provider marks arguments as updatable or immutable. Changing the instance type of an EC2 instance can be done in place (stop, modify, start), while changing the availability zone, or the name of many resources, forces a new object. The plan says so: `~` update in place, `-/+` replace, with the reason `# forces replacement` next to the argument. Replacement of a stateful resource (a database, a disk) means data loss unless you handle it deliberately, so read the plan for any `-/+` or `-` on a resource that holds data.

Immutable infrastructure follows from this: instead of changing a running server, build a new image, create new instances, shift traffic and delete the old ones.

### The lifecycle block

```hcl
resource "aws_launch_template" "app" {
  name_prefix   = "app-"          # a prefix, not a fixed name, so old and new can coexist during replacement
  image_id      = var.ami_id
  instance_type = "t3.medium"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_db_instance" "main" {
  identifier          = "orders-prod"
  engine              = "postgres"
  instance_class      = "db.m6g.large"
  allocated_storage   = 200
  deletion_protection = true       # enforced by AWS, works even outside Terraform

  lifecycle {
    prevent_destroy = true         # any plan that would destroy it fails
  }
}

resource "aws_autoscaling_group" "web" {
  min_size         = 2
  max_size         = 20
  desired_capacity = 2             # initial value only
  # ...

  lifecycle {
    ignore_changes = [desired_capacity]   # the autoscaler owns this value now
  }
}

resource "aws_instance" "app" {
  ami           = var.ami_id
  instance_type = "t3.micro"

  lifecycle {
    replace_triggered_by = [aws_launch_template.app]   # recreate when the template changes
    precondition {
      condition     = data.aws_ami.selected.architecture == "x86_64"
      error_message = "The AMI must be x86_64."
    }
  }
}
```

- **`create_before_destroy`:** the default order is destroy then create. If the old object must keep serving until the new one is ready (a load balancer target, a certificate, a launch template used by a group), reverse it. Constraints: anything with a unique name or a fixed identifier will clash (use `name_prefix` or random suffixes), and the setting propagates to the resources it depends on.
- **`prevent_destroy`:** fails the plan if the resource would be destroyed, including by `terraform destroy` or by removing the block. Remove the lifecycle rule in a separate, reviewed change when you really intend to delete. It does not protect against deletion outside Terraform, so combine it with provider-level protection (`deletion_protection`), backups and restricted IAM.
- **`ignore_changes`:** Terraform still creates the resource with the configured value, then ignores later differences in the listed attributes. Use it for fields managed by something else (autoscaling, a deployment tool that updates the image tag, tags set by policy) and keep the list narrow, because `ignore_changes = all` hides real drift.
- **`replace_triggered_by`:** replace this resource when a referenced resource (or one of its attributes) changes, which is useful when a change has no direct argument link.
- **`precondition` and `postcondition`:** assertions evaluated at plan or apply time with a clear error; also available as `check` blocks and variable `validation` for non-blocking and input checks.

### Forcing and avoiding replacement

```bash
# Recreate one resource on the next apply (since Terraform 0.15.2; replaces the older `terraform taint`)
terraform apply -replace="aws_instance.app"

# Show the plan first
terraform plan -replace="aws_instance.app"
```

`terraform taint` marked a resource in state as degraded; it changes state before a plan is reviewed and is discouraged in favor of `-replace`. If a rename must not replace a resource, add a `moved` block (see the state question). If an argument change would force replacement and you must avoid it, check whether the provider has a separate resource for the attribute, or use `ignore_changes` carefully.

### depends_on and the graph

Terraform infers order from references. `depends_on = [aws_iam_role_policy.app]` adds an explicit edge when the dependency is invisible in the arguments, for example an application that only works after a policy attachment exists. Overuse of `depends_on` makes plans conservative: with data sources, an explicit dependency can delay reading until apply and show "known after apply" everywhere. Prefer expressing the dependency through a real reference, such as using the policy attachment's id in a tag or in a `triggers` map.

### Provisioners and their alternatives

`local-exec` runs a command on the machine running Terraform, `remote-exec` runs commands on the new resource over SSH or WinRM, and `file` copies files. They run only at creation or destruction, do not appear in plans, cannot be re-run safely, can fail halfway and leave a tainted resource. HashiCorp documents them as a last resort. Alternatives: bake software into the image (Packer), pass configuration through `user_data` or cloud-init, use a configuration tool, or use `terraform_data` with `triggers_replace` for orchestration steps that must follow a change. A `null_resource` was the older workaround and `terraform_data` is the built-in replacement.

### Pitfalls

- Assuming `prevent_destroy` protects against deletion from the console or a different Terraform stack.
- `create_before_destroy` with hard-coded names, so the second object fails with "already exists".
- Using `ignore_changes` to silence a diff you do not understand.
- Reading "1 to add, 1 to destroy" as harmless when it is the replacement of a database.
- Provisioners that run scripts nobody can re-run, and `local-exec` that depends on tools installed on a developer laptop.
- Using `depends_on` everywhere "to be safe".

### Follow-ups

- **"How do you do a zero-downtime change to an Auto Scaling group?"** A new launch template version with `create_before_destroy`, an instance refresh configuration, and health checks on the load balancer; or a blue-green setup with two groups and a weighted target.
- **"What does `terraform apply -target` do, and why is it discouraged?"** It limits the plan to one resource and its dependencies, bypassing the full graph, and can leave state and configuration out of step. It is an emergency tool, not a workflow.
- **"What happens when `apply` fails halfway?"** The completed changes are in state, the failed one is not (or is tainted), and nothing is rolled back; fix the cause and apply again.

### References

- [Terraform documentation: The lifecycle meta-argument](https://developer.hashicorp.com/terraform/language/meta-arguments/lifecycle)
- [Terraform documentation: The depends_on meta-argument](https://developer.hashicorp.com/terraform/language/meta-arguments/depends_on)
- [Terraform documentation: Provisioners](https://developer.hashicorp.com/terraform/language/resources/provisioners/syntax)

Commonly asked in DevOps, SRE and cloud interviews (compiled from the standard topics). I did not run Terraform (no binary could be installed here); the HCL was checked for syntax with `python-hcl2`, and the semantics described are from the HashiCorp documentation.

## Terraform in CI/CD: a safe pipeline, secrets, least-privilege credentials, policy as code and testing
<!--
id: terraform-cicd-secrets-policy
level: lead
tags: terraform, ci/cd, pipeline, oidc, secrets, policy as code, opa, sentinel, checkov, tflint, atlantis, terraform test, security
minutes: 28
-->

> [!PROMPT]
> How do you run Terraform safely as a team? Design the CI/CD pipeline for infrastructure changes, explain how the pipeline authenticates to the cloud without long-lived keys, how to keep secrets out of code and state, how to enforce policy and security checks automatically, how to test modules, and how to detect drift.

> [!HINT]
> - What should happen on a pull request and what should happen on merge?
> - Why should the plan that is applied be the plan that was reviewed?
> - How can a pipeline get cloud credentials that expire in minutes?

> [!TLDR]
> Treat infrastructure like application code: changes go through pull requests, and a pipeline runs `fmt -check`, `init`, `validate`, linters and security scanners, then `plan` on the pull request and posts the plan for review; after approval and merge it runs `apply` using the saved plan file so exactly what was reviewed is applied, with a manual approval gate for production. The pipeline authenticates with short-lived credentials (OIDC federation from GitHub Actions or GitLab to an IAM role, one role per environment with least privilege) instead of stored access keys. Keep secrets out of the repository and, where possible, out of state: fetch them from a secrets manager at runtime, mark variables and outputs `sensitive`, and secure the state backend because state still stores resource attributes. Enforce rules with policy as code (OPA/Conftest, Sentinel, or scanners like Checkov and Trivy run against the plan), test modules with `terraform test` and ephemeral sandbox accounts, run a scheduled plan to detect drift, and serialize runs per state with locking so two pipelines never apply at once.

### The pipeline

On a pull request (read-only credentials where possible):

1. `terraform fmt -check -recursive` and `terraform validate`.
2. Linters and scanners: `tflint` (provider-aware lint), `checkov` or `trivy config` (insecure settings: open security groups, unencrypted storage), secret scanning (gitleaks).
3. `terraform plan -out=plan.tfplan`, then `terraform show -no-color plan.tfplan` posted as a comment (Atlantis, GitHub Actions, GitLab, Terraform Cloud and Spacelift do this natively). Convert the plan to JSON (`terraform show -json`) for policy checks.
4. Policy checks against the JSON plan: block public buckets, require tags and encryption, forbid certain instance types or regions, require approval when the plan destroys stateful resources.
5. Human review of the code and the plan; on dangerous plans (any destroy or replacement of data stores) require a second approver.

On merge to the main branch:

6. Re-run `plan` (state may have changed) and, for production, wait for a manual approval; then `terraform apply plan.tfplan`. Applying a saved plan guarantees that what runs is what was reviewed; if the state changed since, the saved plan is rejected as stale and the pipeline plans again.
7. Promote through environments: dev, then staging, then prod, each a separate stack, state and role.

```yaml
# .github/workflows/terraform.yml (shape of a typical pipeline)
name: terraform
on:
  pull_request:
  push:
    branches: [main]

permissions:
  id-token: write      # allow the job to request an OIDC token
  contents: read
  pull-requests: write

jobs:
  plan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: hashicorp/setup-terraform@v3
        with:
          terraform_version: 1.9.8       # pin the version
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::111111111111:role/terraform-plan-dev   # short-lived credentials from OIDC
          aws-region: ap-south-1
      - run: terraform fmt -check -recursive
      - run: terraform init -input=false
      - run: terraform validate
      - run: terraform plan -input=false -out=plan.tfplan
      - run: terraform show -no-color plan.tfplan > plan.txt
```

### Credentials without long-lived keys

Static access keys stored as CI secrets leak and rarely rotate. With OIDC federation the CI provider issues a signed token for each job, the cloud trusts that issuer, and an IAM role (with a trust policy restricted to your repository, branch or environment) is assumed to get credentials that expire in about an hour. Use a separate role per environment, with the plan role read-only and the apply role allowed only from the protected main branch. In AWS the trust policy condition checks the token's `sub` claim (for example `repo:acme/infra:ref:refs/heads/main`); an over-broad condition lets any repository in the organization assume the role.

### Secrets

- Never commit secrets or `.tfvars` with secrets; inject them from the CI secret store or fetch them at runtime from a secrets manager (AWS Secrets Manager, Vault, SSM Parameter Store) with a data source.
- Marking a variable or output `sensitive = true` hides it in logs and plan output, but the value is still **stored in plain text in state**, so encrypt and restrict the state backend. Better: do not have Terraform handle the secret value at all (create the secret container with Terraform and set the value out of band, or let the service generate its own credentials, or use IAM authentication rather than passwords).
- Newer Terraform versions add **ephemeral values** (ephemeral resources, variables and write-only arguments) that are never written to state or plan; use them for secrets where the provider supports it.
- Mask secrets in logs, and make sure plan comments do not publish sensitive values.

### Policy as code and scanning

Policies encode rules once and run them on every change: **Sentinel** (HashiCorp, with Terraform Cloud and Enterprise), **OPA** with Rego policies run by Conftest or a platform, and static analyzers such as **Checkov**, **Trivy**, **tfsec** and **TFLint** rule sets. Examples: S3 buckets must block public access and use encryption; every resource must carry owner and cost-center tags; no security group opens port 22 to the internet; production changes require specific approvers. Cloud-side guardrails (service control policies, Azure Policy, organization policies) cover changes made outside Terraform.

### Testing

- **Static:** `fmt`, `validate`, `tflint`, scanners; fast and run on every change.
- **Native tests:** `terraform test` runs `.tftest.hcl` files against a module with `run` blocks and `assert` conditions; with `command = plan` it checks the plan without creating anything, and provider mocking (1.7 and later) tests logic offline.
- **Integration:** apply an example configuration in a disposable sandbox account (Terratest, or `terraform test` with `command = apply`), check real behavior, destroy it. Slow and costly, so run on module changes or nightly.
- **Plan review in staging:** the cheapest regression test is the same code applied to staging before prod.

```hcl
# modules/web-service/tests/defaults.tftest.hcl
run "creates_two_instances_by_default" {
  command = plan

  variables {
    name       = "demo"
    subnet_ids = ["subnet-aaa", "subnet-bbb"]
  }

  assert {
    condition     = length(aws_instance.this) == 2
    error_message = "Expected two instances by default."
  }
}
```

### Drift, locks and concurrency

- A scheduled pipeline runs `terraform plan -detailed-exitcode` (exit code 2 means changes are pending) and alerts when drift appears.
- State locking prevents concurrent applies on one state; add pipeline-level concurrency groups so runs queue per stack instead of failing.
- Keep applies small and frequent: drift and large plans are easier to reason about when changes are small.
- Record who applied what: the pipeline's logs, the state backend's versioning and the cloud's audit trail (CloudTrail) together answer "who changed this".

### Pitfalls

- Applying from laptops with personal admin credentials, bypassing review.
- Running `apply -auto-approve` without a saved, reviewed plan.
- Long-lived access keys in CI secrets, or a single admin role used by every pipeline and environment.
- Treating `sensitive` as encryption.
- No policy checks, so insecure defaults reach production and are found by a scanner months later.
- A pipeline that cannot run on the main branch when someone merges two PRs at once (no concurrency control).
- No pinned Terraform and provider versions, so the pipeline's behavior changes silently.

### Follow-ups

- **"Atlantis or Terraform Cloud?"** Atlantis is an open-source pull-request automation server you host (plan and apply by comments); Terraform Cloud and competitors add remote runs, policy, state storage and access control as a service. The principle (review the plan, apply from automation) is the same.
- **"How do you give an engineer access to prod?"** Through the pipeline and reviewed pull requests; break-glass admin access with approval and auditing for emergencies.
- **"What would you check in a plan for risk?"** Destroys and replacements of stateful resources, security group and IAM changes, public exposure, changes to shared networking and DNS, and anything affecting many resources at once.

### References

- [Terraform documentation: Running Terraform in automation](https://developer.hashicorp.com/terraform/tutorials/automation/automate-terraform)
- [GitHub documentation: OpenID Connect in AWS](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services)
- [Open Policy Agent: Terraform](https://www.openpolicyagent.org/docs/latest/terraform/)
- [Checkov documentation](https://www.checkov.io/)

Commonly asked in DevOps, SRE and cloud interviews (compiled from the standard topics). I did not run Terraform or any of the scanners (none could be installed here); the HCL was checked for syntax with `python-hcl2` and the workflow file was parsed as YAML to confirm that it is well formed, but it was not run on GitHub. Details such as ephemeral values, provider mocking and the OIDC claim names are from the documentation of the versions current when written; check the versions you use.

## Terraform troubleshooting scenarios: a resource deleted by hand, a stuck lock, a plan that wants to destroy a database, a dependency cycle and a failed apply
<!--
id: terraform-troubleshooting-scenarios
level: senior
tags: terraform, troubleshooting, state lock, drift, plan, dependency cycle, failed apply, import, destroy, incident, debugging
minutes: 26
-->

> [!PROMPT]
> Walk through how you would handle these real situations with Terraform: (1) someone deleted a resource in the console; (2) `apply` fails with "Error acquiring the state lock"; (3) after a refactor, `plan` wants to destroy and recreate the production database; (4) `apply` fails halfway through; (5) Terraform reports "Cycle" or "Error: Invalid for_each argument ... cannot be determined until apply"; (6) the plan keeps showing a change that never goes away.

> [!HINT]
> - Before you run anything that changes state, what do you read first?
> - Which of these are state problems, and which are configuration problems?
> - What is the least destructive way to fix each?

> [!TLDR]
> Start by reading the plan and the error, not by editing state. (1) Resource deleted by hand: `plan` shows it will be created again; apply if you want it back, or remove it from the code or `state rm` it if not. (2) State lock: find out whether a run is really active; if the holder crashed, `terraform force-unlock LOCK_ID`. (3) Plan wants to destroy a database after a refactor: stop, do not apply; usually a rename or move without a `moved` block, or an argument that forces replacement; fix with `moved`, `ignore_changes` or by reverting, and protect it with `prevent_destroy` and `deletion_protection`. (4) Failed apply: no rollback, state records what succeeded, so fix the cause and apply again. (5) Cycles mean two resources reference each other (break the loop with a separate resource or by removing the reference); unknown `for_each` keys mean the keys depend on values only known after apply (use static keys or apply in two steps). (6) A perpetual diff means the provider normalizes a value differently from your configuration (case, ordering, defaults, a field changed by something else): align the value, use `ignore_changes`, or check for a provider bug. Debug with `TF_LOG=DEBUG`, `terraform console`, `terraform state show` and `terraform graph`.

### First principles

1. **Read the plan.** The symbols matter: `+` create, `-` destroy, `~` update in place, `-/+` replace, `<=` data read. The text says why: `# forces replacement` next to the argument, `# (known after apply)`, or "must be replaced".
2. **Do not change state to make an error go away** until you understand it. State surgery is for state problems (a resource in the wrong place), not for configuration errors.
3. **Back up the state** before manual operations (`terraform state pull > backup.tfstate`, or rely on bucket versioning).
4. **Know which problem class it is:** configuration (HCL, references, types), state (missing, wrong or locked), provider or cloud (API errors, permissions, quotas, eventual consistency), or drift (the world changed).

### 1. A resource was deleted in the console

`terraform plan` refreshes, finds the object missing and proposes to create it. If it should exist, apply. If it was removed on purpose, delete it from the code too (the plan then shows nothing, because state is refreshed), or `terraform state rm ADDRESS` if the code must stay for a reason. Then ask why a manual change was possible and tighten permissions.

### 2. "Error acquiring the state lock"

The message names the lock id, operation, who and when. Check whether that run is still alive (a colleague, a CI job). If the process was killed or the CI runner died:

```bash
terraform force-unlock LOCK_ID
```

If a run is still active, wait. With S3 native locking the lock is a `.tflock` object next to the state, and with DynamoDB it is an item in the lock table; deleting these by hand is what `force-unlock` does safely. Also set `-lock-timeout=5m` in pipelines so queued runs wait rather than fail.

### 3. The plan wants to destroy and recreate the production database

Treat this as a stop sign. Common causes and fixes:

- **Renamed or moved resource without `moved`** (including a move into a module, or `count` changing to `for_each`): add a `moved` block from the old address to the new one, and the plan shows no change.
- **An immutable argument changed** (identifier, engine, an encryption setting, the availability zone, the name): revert it, or follow the provider's supported path (snapshot and restore, a new resource and a data migration), not an in-place apply.
- **A variable or data source changed unexpectedly** (a new "latest" AMI, a different default): pin it.
- **Provider upgrade changed defaults:** read the upgrade guide and pin the provider version.

```hcl
moved {
  from = aws_db_instance.orders
  to   = module.database.aws_db_instance.orders
}

resource "aws_db_instance" "orders" {
  identifier          = "orders-prod"
  engine              = "postgres"
  instance_class      = "db.m6g.large"
  allocated_storage   = 200
  deletion_protection = true
  skip_final_snapshot = false
  final_snapshot_identifier = "orders-prod-final"

  lifecycle {
    prevent_destroy = true
  }
}
```

The guardrails (`prevent_destroy`, `deletion_protection`, a final snapshot) turn a mistake into a failed plan or a blocked API call instead of data loss. Add a pipeline rule that fails or requires a second approval when a plan destroys a stateful resource.

### 4. Apply failed halfway

Terraform does not roll back. Resources created before the error are in state, so the next `plan` shows what is left. Read the error: permissions (IAM), quota or limit, an invalid value that `plan` could not catch (a name that already exists, an invalid CIDR), eventual consistency (a resource referenced before it is ready, solved by correct dependencies or a retry), or a timeout. Fix the cause and apply again. If the failed object exists in the cloud but is missing from state (the provider created it, then errored), import it or delete it by hand and re-apply.

### 5. Cycles and unknown for_each keys

```text
Error: Cycle: aws_security_group.a, aws_security_group.b
```

Two security groups that reference each other in inline rules form a cycle. Fix: create the groups without inline rules, then add separate `aws_security_group_rule` or `aws_vpc_security_group_ingress_rule` resources that reference both. `terraform graph | dot -Tsvg > graph.svg` draws the dependency graph.

```text
Error: Invalid for_each argument: the "for_each" map includes keys derived from resource attributes that cannot be determined until apply
```

`for_each` keys (and the number for `count`) must be known at plan time. Use static keys from variables or locals (names you choose), not generated ids. If you must, apply the dependency first with `-target` once (an exception), or split the stack into two states.

### 6. A diff that never goes away

After a clean apply `plan` still shows `~` on the same attribute. Typical causes: the API returns a normalized form (lower case, a sorted list, a JSON policy with different key order or whitespace: use `jsonencode`, and compare with `terraform show`), a default filled in by the provider that your config does not set, something else (an autoscaler, a controller, another Terraform stack) managing the field, or a provider bug. Look at the diff carefully, then align the configuration with what the API returns, use `ignore_changes` for a field another system owns, or upgrade the provider. Two Terraform configurations managing the same resource will fight forever: give each resource a single owner.

### Debugging tools

```bash
terraform validate                       # syntax and internal consistency
terraform fmt -recursive                 # formatting
terraform console                        # evaluate expressions against state and variables
terraform state list                     # what Terraform manages
terraform state show aws_instance.web    # attributes recorded in state
terraform plan -refresh-only             # only show drift, no changes to infrastructure
TF_LOG=DEBUG terraform plan 2> debug.log # provider and API detail (TRACE is more verbose; the log can contain secrets)
terraform graph | dot -Tsvg > graph.svg  # dependency graph
terraform providers                      # provider requirements and versions
```

### Pitfalls

- Running `terraform apply -auto-approve` to "see if it works" in production.
- `state rm` or `import` to silence an error without understanding why state and code differ.
- `-target` as a routine habit, which leaves part of the graph unapplied and unreviewed.
- Pasting `TF_LOG=TRACE` output into a ticket: it can contain tokens and secrets.
- Two stacks or a human and Terraform managing the same resource.
- Skipping the provider upgrade notes when bumping a major version.

### Follow-ups

- **"Terraform says the resource already exists. What do you do?"** It exists in the cloud but not in state: import it (`import` block), then adjust the configuration until the plan is clean; or delete the stray object if it is garbage.
- **"How do you safely destroy something?"** Review `terraform plan -destroy`, check dependents and data (backups, final snapshots), remove protection in a separate change, and run it through the pipeline.
- **"How do you debug a slow plan?"** Check the number of resources per state (split large stacks), the cost of data sources and provider refresh (`-refresh=false` only for diagnosis, not for routine use) and parallelism (`-parallelism`).

### References

- [Terraform documentation: Debugging Terraform](https://developer.hashicorp.com/terraform/internals/debugging)
- [Terraform documentation: Command: force-unlock](https://developer.hashicorp.com/terraform/cli/commands/force-unlock)
- [Terraform documentation: Resource graph](https://developer.hashicorp.com/terraform/internals/graph)

Commonly asked in DevOps, SRE and cloud interviews (compiled from the standard topics). I did not run Terraform here (no binary could be installed), so none of these failures were reproduced; the HCL was checked for syntax with `python-hcl2`, and the error messages are quoted from memory in abbreviated form, so the exact wording differs between versions. The causes and fixes follow the HashiCorp documentation.
