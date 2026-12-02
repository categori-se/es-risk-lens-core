# E&S Risk Lens Core

**Shared records and services for environmental and social risk identification, assessment and management planning.**

E&S Risk Lens connects project evidence, applicable requirements, professional findings, environmental and social action plans, and monitoring. Core is the public foundation for those workflows. [Risk Lens Community](https://github.com/categori-se/es-risk-lens-community) supplies the application for practitioners and teams running it on their own infrastructure.

[Project website](https://categori-se.github.io/es-risk-lens-community/) · [Community application](https://github.com/categori-se/es-risk-lens-community) · [Roadmap](docs/ROADMAP.md) · [Contribute](CONTRIBUTING.md)

The aim is practical: make it easier to explain what a risk finding rests on, what should happen next, who is responsible, and how a decision changes as new evidence arrives.

The public release contains software architecture and contracts, not an underlying project database. Fresh deployments start empty; hosted demonstration data and independently controlled examples are not bundled.

## What Core organizes

| Record | Purpose |
| --- | --- |
| Projects and transactions | Represent one physical project with its components, successive investments and institution-specific transactions. |
| Evidence and source versions | Preserve provenance, document ownership, exact versions, citations and source-use decisions. |
| Requirements and findings | Connect applicable requirement editions to observations, gaps, explanations and uncertainty. |
| Action plans and monitoring | Relate corrective actions to findings, owners, dates, reporting periods and evidence of progress. |
| Review and history | Keep historical lender actions, practitioner judgments and model proposals as separate, attributable records. |
| Exchange contracts | Support authorized handover without changing evidence identities or silently broadening access. |

A shared project identity does not make every account's files public. Identical documents published by different organizations can retain their separate provenance and custody. Evidence reliance and contractual ESAP commitments require their own cited basis.

## Architecture

Core contains portable record contracts, domain services and application interfaces. Community composes those services into a local application and command-line workflow. Optional hosted operations, managed processing and separately licensed content remain outside this repository. Public manual workflows and ordinary authorized export do not require those services.

```text
Community application and CLI ──► Risk Lens Core
Optional hosted composition  ──► the same public Core contracts
Optional models and tools    ──► explicit, permission-scoped interfaces
```

Storage adapters enforce their own authority while preserving the same source, revision and history semantics. Institutional publications, client documents and model weights are independent of the software licence.

## Develop with Core

Use Node.js 24 or later. Clone this repository, then run:

```sh
npm ci
npm test
```

The package exposes shared ESM interfaces and source subpaths under `@categori/es-risk-lens-core`. Community consumes an immutable Core revision. The initial public release is a source preview; it does not include desktop installers, a model or a preloaded institutional policy corpus.

## AI integration roadmap

Our current development focus is improving the AI interfaces used for environmental and social risk identification and management planning. Work includes cited retrieval, structured gap and action proposals, policy-edition context, evaluation against dated evidence, and easier practitioner correction. Models assist the review process; generated text is a draft until an authorized person accepts it through the relevant workflow.

See the [roadmap](docs/ROADMAP.md) for the work in progress and contribution opportunities.

## Collaborate

We welcome contributions from environmental and social practitioners, developers, researchers, designers and document-tool maintainers. Useful contributions include reproducible workflow issues, source-citation and export tests, accessible interface improvements, parser fixes, and evaluations using material you are entitled to share.

Start with [CONTRIBUTING.md](CONTRIBUTING.md). Use synthetic examples in public issues and pull requests. Keep client data, credentials, restricted policy text and private operational configuration out of contributions.

## Licence and acknowledgements

Application-owned source is licensed under [Apache-2.0](LICENSE). Third-party components retain their own licences and notices. See [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md) and [NOTICE](NOTICE). Institutional names identify their respective owners and do not imply endorsement.
