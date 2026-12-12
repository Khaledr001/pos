# Large international e-invoicing companies as UAE ASPs: API, partner model and pricing for a multi-tenant POS vendor (as of 12 December 2026)

Research date: 12 December 2026. About 38 search and fetch calls. Several vendor pages could not be fetched (HTTP 403/404, or a login wall on the Storecove docs). Where a fact comes only from a search-engine snippet and not from a fetched page, it is marked **(snippet only, page not fetched)**. Background knowledge not confirmed this session is marked **(unverified)**.

Mandate context, needed to read the rest:
- Phase 1 covers businesses with revenue of AED 50m or more. They must appoint an ASP by 30 Oct 2026 and go live on 1 Jan 2027. Phase 2 covers all other businesses, including SMEs, which must appoint an ASP by 31 Mar 2027 and go live on 1 Jul 2027 — [Sovos press release, 21 Jul 2026](https://sovos.com/press-releases/sovos-compliance-network-now-ready-for-uae-e-invoicing-mandate-via-accredited-partner-invoicenow-biz/)
- Ministerial Decision No. 56 of 2026 moved the large-business ASP deadline from 31 Jul 2026 to 30 Oct 2026. It also replaced the pre-approval model with direct accreditation, and MD No. 168 of 2026 later set the accreditation rules — [Banqup blog (snippet only)](https://www.banqup.com/en-be/resources/blog/uae-confirms-phased-e-invoicing-mandate-rollout). Older vendor pages still give July 2026 dates (for example [Avalara VATLive](https://www.avalara.com/us/en/vatlive/country-guides/africa-and-middle-east/united-arab-emirates/e-invoicing-in-the-uae.html) and [Basware](https://e-invoicing-compliance.basware.com/en/the-uae-e-invoicing-mandate-2025-key-updates-for-tax-ap-and-ar-professionals)). Treat those as stale.
- UAE Peppol participant ID format: scheme `0235` followed by the 10-digit TIN, issued by the FTA during onboarding — [UAE Electronic Invoicing Guidelines, Oct 2026 (snippet only)](https://mof.gov.ae/wp-content/uploads/2026/10/UAE-Electronic-Invoicing-Guidelines_En.pdf)
- Specifications: PINT AE Billing (v1.0.4 on the Peppol docs site), PINT AE Self-Billing, and the Tax Data Document (TDD) for corner-5 reporting — [Peppol PINT AE](https://docs.peppol.eu/poac/ae/pint-ae/)

---

## 1. UAE accreditation status (official MoF list) and dates

### Takeaway
The official MoF page, read on 12 Dec 2026, lists 91 ASPs under Ministerial Decision 168 of 2026. Of the global players named in the brief, **Pagero, Avalara, EDICOM, Comarch, SAP and ecosio (Vertex group) are on the list**. **Sovos, Basware, Vertex (as its own entity), Tungsten, Banqup/Unifiedpost and Storecove are not.** Sovos sells UAE coverage through the accredited local partner InvoiceNow Biz. Storecove has a UAE entity but no listing. Three other international players are also on the list: **Fonoa, Qvalia and Amazon Web Services EMEA SARL**.

### Cited Findings
- **Official list:** The MoF page is titled "eInvoicing Accredited Service Providers (ASPs)". It cites Ministerial Decision No. 168 of 2026, says the list "is updated periodically", and shows a footer "Last updated on 11/12/2026" (most likely 11 Dec 2026). It has 91 entries, each with an accreditation number, and gives no per-entry dates — [MoF ASP list](https://mof.gov.ae/en/about-us/initiatives/einvoicing/einvoicing-accredited-service-providers-asps/)
- **On the list (entry number, accreditation no.)** — all from [MoF ASP list](https://mof.gov.ae/en/about-us/initiatives/einvoicing/einvoicing-accredited-service-providers-asps/):
  - Pagero Gulf FZ-LLC (#60, 153759). Contact email is on a Thomson Reuters domain.
  - Avalara Gulf Technologies LLC (#5, 134809)
  - EDICOM Middle East Services (#26, 102434)
  - Comarch Middle East FZ LLC (#15, 110668)
  - SAP Middle East & North Africa LLC (#66, 197202)
  - Ecosio Emea Information Technology Services - FZCO (#25, 132670). ecosio belongs to the Vertex group (unverified this session).
  - Fonoa Gulf Technology Services LLC (#31, 149104)
  - Qvalia Technologies (#62, 193458)
  - Amazon Web Services EMEA SARL (Branch) (#3, 165787)
  - InvoiceNow biz - F.Z.C (#42, 184465), Sovos's local partner
  - Big-4 and large advisory firms: Deloitte & Touche - M E (#22), EY Consulting LLC (#28), BDO Digital Solutions FZ-LLC (#9)
  - DP World Digital GCC FZE (#24)
  - Regional or Indian-origin software players: Zoho Software Trading LLC (#91), Tally Software Solutions FZCO (#73), Defmacro Software DMCC / ClearTax (#21), TAXILLA FINOPS 360 (#74), Wafeq FZ-LLC (#86)
- **Not on the list (12 Dec 2026):** Sovos, Basware, Vertex Inc., Tungsten Automation, Banqup, Unifiedpost, Storecove, Thomson Reuters (as its own entity), Cegedim, Esker, Coupa, Tradeshift, Seeburger, OpenText, IBM, Oracle, TrueCommerce — [MoF ASP list](https://mof.gov.ae/en/about-us/initiatives/einvoicing/einvoicing-accredited-service-providers-asps/)
- **MoF pages disagree.** An older MoF "pre-approved" page under MD 64 of 2025 puts some providers, Avalara among them, in a "final production assessment stage", with "Full Accreditation will be granted upon the successful completion of the remaining technical requirements" — [MoF pre-approved page (snippet only)](https://mof.gov.ae/en/about-ministry/mof-initiatives/einvoicing/pre-approved-einvoicing-service-providers). The first pre-approved list was published 29 Sep 2025 — [MoF PDF, Sep 2025](https://mof.gov.ae/wp-content/uploads/2025/09/List-and-Contact-Details-of-the-Ministry-of-Finance-Pre.pdf)
- **Third-party snapshot, Aug 2026:** An independent aggregator using the register "retrieved 28 August 2026" had 52 rows. It included Pagero, EDICOM, Comarch and SAP, but **not Avalara**. Its own counts are inconsistent (it says 48 accredited + 9 pre-approved) — [ASP Select](https://aspselect.ae/guides/uae-accredited-asp-list.html). Avalara therefore appears to have been added between late Aug and Dec 2026. That is an inference from the two snapshots.

**Per provider:**
- **Pagero (Thomson Reuters, "ONESOURCE Pagero"):** On the first MoF pre-approved list, 29 Sep 2025 — [Thomson Reuters newsroom](https://europe.thomsonreuters.com/newsroom/pagero-part-of-thomson-reuters-listed-as-pre-approved-e-invoicing-service-provider-in-the-uae). An Orbitax news item headlined "ONESOURCE Pagero receives full [accreditation]" gives full accreditation as 2026-07-23 — [Orbitax (snippet only; page returned 403)](https://orbitax.com/news/country/article/ONESOURCE-Pagero-receives-full_a59573a8-86f2-11f1-b1cc-6a1c7f48d234)
- **Avalara:** A March 2026 blog said Avalara had "incorporated a legal entity and local office in Dubai and is currently applying for Accredited Service Provider status" — [Avalara blog, Mar 2026](https://www.avalara.com/us/en/blog/2026/03/uae-e-invoicing-mandate-2026-readiness-asp-pint-ae). It is on the MoF list by Dec 2026 (#5). I found no Avalara press release announcing accreditation.
- **EDICOM:** Says it is "officially accredited by the UAE Ministry of Finance as an e-Invoicing Service Provider", authorised to onboard users, exchange invoices and report to the FTA. The page shows "26.8.2026 (Updated)" and gives no accreditation date — [EDICOM blog](https://edicomgroup.com/blog/united-arab-emirates-electronic-invoicing-project)
- **Comarch:** Pre-approved on the Sep 2025 list — [Comarch news](https://www.comarch.com/trade-and-services/data-management/news/comarch-named-a-pre-approved-e-invoicing-service-provider-in-the-uae/). Sources disagree on the full ASP date. One VATupdate item, dated 24 Apr 2026, reports Comarch "approved as FTA accredited service provider" — [VATupdate Apr 2026](https://www.vatupdate.com/2026/04/24/comarch-approved-as-fta-accredited-service-provider-for-uae-e-invoicing-mandate/). Another, from 17 Jul 2026, reports official ASP designation on 9 Jul 2026 — [VATupdate Jul 2026](https://www.vatupdate.com/2026/07/17/comarch-approved-as-an-e-invoicing-provider-in-uae/). Comarch's own UAE product page still says it is "actively progressing through" approval, which is stale — [Comarch UAE page](https://comarch.com/trade-and-services/data-management/e-invoicing/e-invoicing-in-uae/)
- **SAP:** Pre-approved on 7 Apr 2026 for SAP Document and Reporting Compliance, "subject to receiving final accreditation", and described as the first ERP vendor on the list — [SAP News MENA, 7 Apr 2026](https://news.sap.com/mena/2026/04/uae-ministry-of-finance-approves-sap-as-einvoicing-service-provider/). It is on the Dec 2026 MoF list (#66).
- **Vertex / ecosio:** ecosio's UAE FZCO is listed. Vertex itself is not. Vertex's developer docs carry a UAE PINT AE page last updated 2026-12-09 — [Vertex developer docs](https://developer.vertexinc.com/einvoicing/docs/united-arab-emirates-overview)
- **Sovos:** Not listed itself. On 21 Jul 2026 Sovos announced UAE readiness "via Accredited Partner InvoiceNow Biz", which supplies "local accreditation" — [Sovos press release](https://sovos.com/press-releases/sovos-compliance-network-now-ready-for-uae-e-invoicing-mandate-via-accredited-partner-invoicenow-biz/). Sovos's own docs describe the taxpayer "selecting Sovos as the ASP in EmaraTax" — [Sovos docs, EmaraTax onboarding (snippet only)](https://docs.sovos.com/indirect-tax/indirect-tax-products/einvoicing/compliance-network/country-setup-guides/united-arab-emirates/emaratax-onboarding). That wording conflicts with the partner model and should be clarified with Sovos.
- **Storecove:** Not listed. A blog post of 13 Jul 2026 says Storecove "officially established a legal entity in the United Arab Emirates" in the Meydan Free Zone and is targeting ASP accreditation by **August 2026** — [Storecove blog](https://www.storecove.com/blog/nl/storecove-expands-into-the-uae-strengthening-our-commitment-to-the-gulfs-digital-future/). It was still not on the MoF list on 12 Dec 2026, so the target was missed or the application is still pending.
- **Banqup (formerly Unifiedpost):** Not an ASP. With Clever Science, it built the FTA's **Peppol Corner 5 access point**, the hub linking the FTA to Peppol. Design and implementation started in late 2025 and finished in May 2026, and Banqup provides managed services for it — [Banqup news](https://www.banqup.com/resources/news/banqup-builds-e-invoicing-system-for-the-united-arab-emirates-federal-tax-authority)
- **Tungsten Automation:** Says it is "actively working toward aligning our solutions with UAE's requirements" and claims no accreditation — [Tungsten blog](https://www.tungstenautomation.com/blog/tungsten-automation-here-to-support-you-with-uaes-e-invoicing-mandate)
- **Basware:** Publishes UAE guidance only and claims no accreditation — [Basware UAE](https://e-invoicing-compliance.basware.com/en/why-the-uae-e-invoicing-mandate-is-more-urgent-than-you-think)

### Inferences
- For a contract signed in Dec 2026, only the providers on the MoF page can legally act as the ASP. Of the brief's list, that is Pagero, Avalara, EDICOM, Comarch, SAP and ecosio, plus the additional global names Fonoa and Qvalia. Sovos is usable only through InvoiceNow Biz, which adds a second party to the chain.
- The live MoF page no longer separates "pre-approved" from "fully accredited". The client should ask each vendor for its accreditation certificate and check the number against the MoF page before signing.

### Gaps
- No per-entry accreditation dates are published by MoF. Full-accreditation dates for Avalara, EDICOM, ecosio, Fonoa, Qvalia and SAP were not found.
- Whether Storecove's application is pending or was refused: no source found.

---

## 2. API: input formats, PINT AE conversion, sandbox, webhooks, docs, SDKs

### Takeaway
Only three providers have **public** developer documentation: **Avalara** (E-Invoicing and Live Reporting API, with SDKs), **Pagero** (REST/JSON partner APIs on pagero.github.io) and **Vertex/ecosio** (a UAE PINT AE page on developer.vertexinc.com). Qvalia advertises a JSON REST API and a Partner API. Storecove is known for a JSON-in, UBL/PINT-out REST API with legal-entity and Peppol-identifier endpoints and a sandbox, but it is not accredited. EDICOM, Comarch, SAP, Fonoa and Sovos publish no API details for the UAE.

### Cited Findings
**Avalara (E-Invoicing and Live Reporting, "ELR")**
- Avalara describes "a global API that allows you to connect your system to our service" — [Avalara partner API blog](https://www.avalara.com/blog/en/north-america/2023/05/e-invoicing-easier-avalara-partner-api.html)
- Generated SDK docs give the sandbox base `https://api.sbx.avalara.com/einvoicing`, `POST /documents` to submit, and `GET /documents/{documentId}/$download` to retrieve — [Avalara PHP SDK docs on GitHub](https://github.com/avadev/Avalara-SDK-PHP/blob/619692f0b9ecc7147c2723540f5c0b9540de5872/docs/EInvoicing/V1/DocumentsApi.md). Official SDKs exist for npm (`avalara-sdk`), PHP (`avalara/avalara_sdk`) and Ruby (`avalara_sdk`) — [npm](https://npmjs.com/package/avalara-sdk), [Packagist](https://packagist.org/packages/avalara/avalara_sdk), [RubyDoc](https://www.rubydoc.info/gems/avalara_sdk/25.8.1/AvalaraSdk/EInvoicing/V1/DocumentsApi). The npm SDK lists the status check as `GET /document/{documentId}/status`, singular, which differs from the other paths.
- **UAE input format:** For UAE, "the supported mandate is E-Invoice and the supported outbound format is UBL." The caller needs an "Avalara E-Invoicing and Live Reporting account" plus an API key and secret — [Zuora docs, Avalara UAE configuration](https://docs.zuora.com/en/zuora-billing/bill-your-customer/leverage-advanced-capabilities/e-invoicing/country-specific-configurations-management/country-specific-configurations-in-avalara-for-united-arab-emirates/configure-e-invoicing-in-avalara-for-united-arab-emirates). This suggests UAE submissions are UBL, not Avalara JSON; confirm with Avalara.
- **Status delivery:** Webhooks exist. Chargebee's integration guide says to "configure webhook in Avalara using the webhook URL generated by Chargebee and enter the same Avalara Webhook Secret" — [Chargebee tutorial](https://www.chargebee.com/tutorials/avalara-elr-integration-guide). I found no official event-type reference.
- **Peppol IDs:** "for countries that are part of the Peppol network, Avalara collects information and completes the activation on your behalf"; the customer enters an existing Peppol ID or applies for one through Avalara — [Zuora docs (snippet only)](https://docs.zuora.com/zuora-billing/bill-your-customer/leverage-advanced-capabilities/e-invoicing/country-specific-configurations-management/country-specific-configurations-in-avalara-for-united-arab-emirates)
- **Sandbox:** NetSuite's sandbox sends test e-documents to Avalara's sandbox, which "works with the test modes of tax authorities and networks such as PEPPOL" — [Oracle NetSuite docs (snippet only)](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_0319043032.html)
- **Billing-platform integrations:** Zuora, Chargebee and NetSuite each integrate Avalara ELR for UAE. This is the same pattern a POS vendor would follow — [Zuora](https://docs.zuora.com/zuora-billing/bill-your-customer/leverage-advanced-capabilities/e-invoicing/country-specific-configurations-management/country-specific-configurations-in-avalara-for-united-arab-emirates), [Chargebee](https://www.chargebee.com/tutorials/avalara-elr-integration-guide)

**Pagero / ONESOURCE Pagero**
- Public docs live at pagero.github.io (the "Pagero connectivity tool kit"). "The APIs are based on REST principles with resources represented in JSON format"; a token is required; each sub-API is versioned separately — [Pagero API guidelines](https://pagero.github.io/partners/apis/api-guidelines), [Pagero toolkit](https://pagero.github.io)
- **REST APIs are aimed at partners:** the docs say they are "currently only recommended for partners", not direct customers — [pagero.github.io/partners/apis (snippet only)](https://pagero.github.io/partners/apis)
- Use the File API for partner-to-Pagero documents, one document per file. After an HTTP 200/201, check that the file was processed into a document — [Partner integration guidelines (snippet only)](https://pagero.github.io/partners/partner-integration-guidelines). A simpler Interchange endpoint is also available: `https://api.pageroonline.com/incoming/v1/{documentType}/{sendMode}` — [Pagero HTTPS solutions (snippet only)](https://pagero.github.io/communication/advanced/https.md)
- Thomson Reuters lists Pagero APIs in its developer catalogue — [TR API catalogue](https://developers.thomsonreuters.com/pages/api-catalog/1c016fe8-d97d-4c15-8bbf-1e057fab1fdd)
- **Input formats:** Pagero has historically converted ERP-native and proprietary formats into the target format (unverified this session). The ONESOURCE page cites "pre-built integrations for common ERP systems, in addition to other direct API integrations" — [ONESOURCE E-Invoicing MENA (snippet only)](https://mena.thomsonreuters.com/en/c/e-invoicing.html)
- **Sandbox:** A third-party Odoo connector says production use needs "ASP onboarding, official API documentation, sandbox credentials". That implies Pagero issues sandbox credentials during onboarding, not self-serve — [Odoo app listing (snippet only)](https://apps.odoo.com/apps/modules/19.0/pandora_uae_einvoice_pagero)
- Webhook or event-API details for status: not found. The partner-guidelines and capabilities pages returned 404 when fetched.

**Vertex e-Invoicing / ecosio**
- The UAE page covers Peppol PINT AE for B2B and B2G. The TDD "is generated automatically" from each PINT AE invoice, both sent and received, and is transmitted to the FTA in parallel with the Peppol exchange. Line-level configurations are not supported. Last updated 2026-12-09 — [Vertex developer docs](https://developer.vertexinc.com/einvoicing/docs/united-arab-emirates-overview)
- ecosio describes an "API-driven infrastructure for connecting existing business software" and says its UAE support handles Peppol exchange and FTA reporting "in one process" — [ecosio UAE blog (snippet only)](https://ecosio.com/en/blog/the-uae-e-invoicing-mandate/), [ecosio changelog, 2 Mar 2026 (snippet only)](https://hello.ecosio.com/changelog/getting-ready-for-uaes-b2b-and-b2g-e-invoicing-mandate)
- Input format, webhooks and sandbox are not stated on the UAE page.

**Qvalia**
- REST APIs for Invoicing ("send, receive, and manage invoice documents"), Order, OCR and Enrichment. The sample posts `Content-Type: application/json`. A Partner API is documented separately. Sandbox and webhooks are not mentioned — [Qvalia UAE page](https://qvalia.com/uae-e-invoicing-solutions-peppol-pint-ae/)

**Storecove (not accredited)**
- Storecove markets a single RESTful JSON API that automatically turns standard invoice entries into compliant UAE PINT AE — [Storecove PINT-AE blog (snippet only)](https://www.storecove.com/blog/en/pint-ae-explained-what-the-uaes-e-invoicing-data-dictionary-means-for-businesses/)
- API v2 at `api.storecove.com/api/v2/`. Developers request a "developer sandbox account". Endpoints cover creating, reading, updating and deleting legal entities, creating Peppol identifiers per `legal_entity_id`, and webhook instances — [Storecove docs (snippet only; app.storecove.com/docs is behind a login wall when fetched)](https://www.storecove.com/docs)
- One integrator notes that webhooks require "a webhook setup for every legal entity in the Storecove Portal" — [Celigo docs (snippet only)](https://docs.celigo.com/hc/en-us/articles/43056355189147)

**EDICOM, Comarch, SAP, Fonoa, Sovos**
- **EDICOM:** The UAE page says the supplier's ASP validates incoming data "in a format agreed" and converts it to PINT AE XML if needed. It names no API or input formats — [EDICOM blog](https://edicomgroup.com/blog/united-arab-emirates-electronic-invoicing-project)
- **SAP:** DRC is aimed at SAP ERP environments. The release names no API for third-party software — [SAP News](https://news.sap.com/mena/2026/04/uae-ministry-of-finance-approves-sap-as-einvoicing-service-provider/)
- **Comarch:** Says it is aligned with Peppol and PINT AE. I found no public UAE API docs — [Comarch UAE](https://comarch.com/trade-and-services/data-management/e-invoicing/e-invoicing-in-uae/)
- **Fonoa:** Claims structured invoice generation, validation, TDD reporting and Peppol connectivity "on one platform". I found no public UAE API reference — [Fonoa UAE blog](https://www.fonoa.com/resources/blog/uae-e-invoicing)
- **Sovos:** Implementation-guide pages for UAE exist on docs.sovos.com, covering supported business processes and EmaraTax onboarding. The Sovos ASP "validates the invoice against UAE PINT standards and transmits it through the PEPPOL network" — [Sovos docs (snippet only)](https://docs.sovos.com/indirect-tax/indirect-tax-products/einvoicing/compliance-network-implementation-guide/united-arab-emirates/about-compliance-in-united-arab-emirates). The press release names no API — [Sovos PR](https://sovos.com/press-releases/sovos-compliance-network-now-ready-for-uae-e-invoicing-mandate-via-accredited-partner-invoicenow-biz/)

### Inferences
- The client's existing "submit over HTTPS + webhook callback" adapter fits Avalara most directly: public sandbox URL, SDKs and webhooks. Two caveats: it would likely have to generate UBL/PINT AE itself, and Avalara ELR's per-tenant account model has to be confirmed. Pagero's partner REST/JSON APIs also fit, but the docs are written for partners, so the client would need a partner agreement first.
- Storecove's JSON-to-PINT AE model with per-tenant legal entities is the best architectural match for a multi-tenant POS, but it cannot be the ASP of record today.

### Gaps
- Whether Avalara, Pagero, ecosio, EDICOM or Fonoa accept a JSON invoice and convert it to PINT AE for UAE specifically. Only Storecove (not accredited) and Qvalia (JSON sample) suggest JSON input.
- Official webhook event catalogues (delivery status, FTA TDD acknowledgement) for Avalara, Pagero, Vertex/ecosio: not found.
- No UAE-specific developer docs found for EDICOM, Comarch, SAP DRC or Fonoa.

---

## 3. Partner / ISV / reseller program: one integration serving many client businesses

### Takeaway
Explicit public ISV models for embedding UAE e-invoicing in third-party software exist at **Qvalia** (Embedded Peppol through a Partner API, full white-label, Hosted Access Point, resellers), **Pagero** (REST APIs "recommended for partners") and **Avalara** (a partner API, integrated by Zuora, Chargebee and NetSuite). **Storecove** is ISV-first, with legal entities and Peppol IDs created per tenant through the API, but it is not accredited. EDICOM, Comarch, SAP, Fonoa, ecosio and Sovos publish no ISV terms for the UAE. No provider publicly states who signs the contract with each end business. In the UAE each taxpayer appoints its ASP, and the Peppol ID is created when the ASP is selected in EmaraTax, so per-tenant onboarding involves the end business.

### Cited Findings
- **Qvalia partner models:**
  - Embedded Peppol: software vendors add UAE e-invoicing to their product through the Partner API
  - White-label e-invoicing: Qvalia's platform under the partner's brand and domain
  - Hosted Access Point: for providers holding their own ASP accreditation
  - Reseller partners
  — [Qvalia UAE page](https://qvalia.com/uae-e-invoicing-solutions-peppol-pint-ae/)
- **Pagero:** The REST APIs are "currently only recommended for partners", and there are dedicated partner integration guidelines — [pagero.github.io (snippet only)](https://pagero.github.io/partners/apis). No public UAE partner commercial terms found.
- **Avalara:** Publicises its ELR API for partners. Zuora, Chargebee and NetSuite are live integrators, with UAE configured in Zuora — [Avalara partner API blog](https://www.avalara.com/us/en/blog/e-invoicing-easier-avalara-partner-api.html), [Zuora UAE config](https://docs.zuora.com/en/zuora-billing/bill-your-customer/leverage-advanced-capabilities/e-invoicing/country-specific-configurations-management/country-specific-configurations-in-avalara-for-united-arab-emirates/configure-e-invoicing-in-avalara-for-united-arab-emirates). In the Zuora model each merchant holds its own "Avalara E-Invoicing and Live Reporting account" and API key, so the end business contracts with Avalara (inference from the prerequisites).
- **Storecove:** API endpoints create legal entities and Peppol identifiers per legal entity — [Storecove docs (snippet only)](https://www.storecove.com/docs). Not accredited in the UAE, so it cannot be used for UAE taxpayers as of Dec 2026.
- **Sovos:** A partnership between a global platform and a local ASP (InvoiceNow Biz). Existing customers "add UAE e-Invoicing" without changing integration — [Sovos PR](https://sovos.com/press-releases/sovos-compliance-network-now-ready-for-uae-e-invoicing-mandate-via-accredited-partner-invoicenow-biz/)
- **ecosio:** Invites partners to "join our network to deliver world-class EDI and e-invoicing solutions together". No terms found — [ecosio (snippet only)](https://ecosio.com/en/?p=76123)
- **Peppol ID / TRN registration:** The taxpayer selects its ASP in EmaraTax, which creates the PEPPOL participant ID — [Sovos docs, EmaraTax onboarding (snippet only)](https://docs.sovos.com/indirect-tax/indirect-tax-products/einvoicing/compliance-network/country-setup-guides/united-arab-emirates/emaratax-onboarding). The participant ID is 0235 + TIN, "issued by FTA as part of the onboarding process" — [MoF Guidelines Oct 2026 (snippet only)](https://mof.gov.ae/wp-content/uploads/2026/10/UAE-Electronic-Invoicing-Guidelines_En.pdf)

### Inferences
- No provider can register a tenant's UAE Peppol ID purely through an API. Each tenant business has to take an action in EmaraTax (appointing the ASP), and the provider then activates the 0235 identifier. The POS vendor's onboarding flow should include a guided "appoint ASP in EmaraTax" step for each tenant.
- For a multi-tenant SaaS, look for a contract where the POS vendor is the integration partner and each tenant either accepts the ASP's terms by click-through or is covered by a reseller agreement. Of the global players, only Qvalia publicly offers reseller and white-label options.

### Gaps
- None of Pagero, Avalara, EDICOM, Comarch, ecosio or Fonoa publishes whether a single ISV contract can cover many UAE taxpayers, or whether each taxpayer must sign directly.
- No API for tenant (sub-account) creation was confirmed for any accredited global provider. Only Storecove (unaccredited) documents one.

---

## 4. Receiving (corner 4), archival, and corner-5 FTA reporting

### Takeaway
Every accredited ASP is by definition responsible for corner-5 Tax Data Document reporting on both sent and received invoices. Vertex/ecosio documents that TDD generation is automatic. Inbound reception through an API is documented only for Qvalia ("send, receive") and generically by Pagero and Avalara. Archiving stays the taxpayer's legal responsibility even when outsourced.

### Cited Findings
- "Only Accredited Service Providers are authorized to validate and exchange eInvoices in the UAE and report tax data to the Federal Tax Authority" — [MoF accreditation service page (snippet only)](https://mof.gov.ae/en/services/accreditation-of-einvoicing-service-providers/)
- **Vertex/ecosio:** The TDD is generated automatically for "every UAE invoice sent or received" and transmitted to the FTA alongside the Peppol exchange — [Vertex developer docs](https://developer.vertexinc.com/einvoicing/docs/united-arab-emirates-overview)
- **EDICOM:**
  - The supplier's ASP reports tax data to the FTA, and the FTA returns an electronic acknowledgement.
  - The buyer's ASP validates and delivers the invoice in the agreed format.
  - Taxpayers "remain legally responsible for archiving" even when they outsource to an ASP.
  — [EDICOM blog](https://edicomgroup.com/blog/united-arab-emirates-electronic-invoicing-project)
- **Qvalia:** The invoicing API covers send and receive. There is also a web app to "send and receive invoices and monitor status" — [Qvalia UAE](https://qvalia.com/uae-e-invoicing-solutions-peppol-pint-ae/)
- **Pagero:** "businesses can exchange and report e-invoices in compliance with the UAE e-invoicing model" — [Thomson Reuters UAE page (snippet only)](https://europe.thomsonreuters.com/en/compliance/solutions/e-invoicing-united-arab-emirates)
- **Avalara:** Corner 2 validates and converts to PINT AE XML — [Avalara blog](https://www.avalara.com/us/en/blog/2026/03/uae-e-invoicing-mandate-2026-readiness-asp-pint-ae)

### Inferences
- The POS vendor should not need to send anything to the FTA itself. Its gateway adapter needs (a) an outbound submit, (b) callbacks for Peppol delivery and FTA TDD acceptance, and (c) an inbound feed for supplier invoices, which matters for restaurant and retail purchases.

### Gaps
- No provider-specific documentation on inbound webhook payloads, or on whether the FTA TDD acknowledgement is exposed as a separate status, was found for Avalara, Pagero, EDICOM or Comarch.
- Archive retention periods offered by each provider: not found.

---

## 5. Pricing

### Takeaway
**None of the accredited global providers (Pagero, Avalara, EDICOM, Comarch, SAP, ecosio/Vertex, Fonoa) publishes UAE prices.** Qvalia is the only one with a public, self-serve price list, in EUR and not UAE-specific: from €9/month for 25 messages up to €899/month for 30,000. UAE market figures from local consultancies run from about AED 0.50 to 2 per invoice and AED 500 to 5,000 per month for subscriptions, but none is attributed to a named global provider.

### Cited Findings
- **Qvalia (EUR, billed monthly, cancel anytime with 30 days' notice):**
  - Connect Small: €9 for 25 messages, €1 per extra
  - Connect Medium: €39 for 100 messages, €1 per extra (API access starts at this plan)
  - Connect Large: €99 for 1,000 messages, €0.50 per extra
  - Connect 1X: €299 for 5,000 messages
  - Connect 2X: €499 for 12,000 messages
  - Connect 3X: €899 for 30,000 messages
  - No setup fees listed. No UAE or partner pricing shown. No date on the page.
  — [Qvalia pricing](https://qvalia.com/pricing/)
- **Pagero, Avalara, EDICOM, Comarch, SAP, ecosio, Fonoa:** No public UAE pricing found on vendor pages or in searches. A UAE cost guide (TrustBill, 4 Jul 2026) attributes no prices to any of these vendors — [TrustBill cost guide](https://trustbill.ae/en/blog/uae-e-invoicing-cost-pricing-guide)
- **Storecove (not accredited):** Third-party figures conflict and are unreliable — "Pricing Starts At: €495 / mo" ([Slashdot](https://slashdot.org/software/p/Storecove/)) against "Starting Price $2500 Per Month" ([Capterra](https://www.capterra.com/p/204604/Storecove/)). A third-party summary says Storecove's own pricing page lists per-10k-document charges by volume band (0–50k, 50k–250k, 250k–1m) — [TechBloat (snippet only)](https://www.techbloat.com/software/storecove-e-invoicing-api/). The official pricing URL I tried returned 404.
- **UAE market ranges** (generic, not vendor-specific):
  - AED 0.50 to 2 per invoice and AED 500 to 5,000 per month for subscriptions — [TrustBill, 4 Jul 2026](https://trustbill.ae/en/blog/uae-e-invoicing-cost-pricing-guide)
  - Other guides cite AED 0.15 to 0.75 per invoice for low-volume plans, AED 1,500 to 25,000 per month tiers, enterprise flat fees of AED 150,000 to 600,000 per year, and implementation of AED 25,000 to 100,000+ — [search snippets from massive.ae / businex360 / fanpino (snippet only)](https://massive.ae/e-invoicing-uae/accredited-service-providers), [businex360](https://businex360.com/blog/uae-e-invoicing-cost-pricing-guide/), [fanpino](https://fanpino.com/en/blog/uae-e-invoicing-asp-pricing-accounting-software-integration/)
- **Benchmarks from regional or accounting-software ASPs:**
  - Zoho Books sells one-time packs from AED 41 per 100 transactions up to AED 20,000 per 100,000 — [fanpino (snippet only)](https://fanpino.com/en/blog/uae-e-invoicing-asp-pricing-accounting-software-integration/)
  - Xero UAE includes e-invoicing "at no additional cost" — [Xero UAE (snippet only)](https://www.xero.com/ae/accounting-software/send-invoices/e-invoicing-software/)
  - TrustBill offers "50 invoices/month free" — [TrustBill](https://trustbill.ae/en/blog/uae-e-invoicing-cost-pricing-guide)
- **Regulatory pricing note (unverified):** One search snippet claims a Ministerial Decision provides "per annum (100) hundred free eInvoice exchange and reporting services". The fetched TrustBill guide does not mention it, and I could not confirm the clause in the decision — [MoF ASP selection considerations PDF (snippet context)](https://mof.gov.ae/wp-content/uploads/2026/02/Considerations-for-selecting-an-Accredited-Service-Provider_V-1.0-23Feb2024.pdf). The MoF does list "pricing transparency" among its ASP selection criteria (same source, snippet only).

### Inferences
- Global enterprise ASPs (Pagero, EDICOM, Comarch, SAP, Fonoa, Sovos) almost certainly price by quote, with annual minimums. Their absence from public price lists matches an enterprise sales model. Qvalia's published low-volume tiers (€9 to €39 a month) are the only global evidence of SME-sized pricing.
- At AED 0.50 to 2 per invoice, a high-transaction POS tenant such as a restaurant would face material costs if B2C receipts were routed through the ASP. Whether B2C is in scope for Peppol exchange should be checked separately; it is outside this note's scope.

### Gaps
- No partner, wholesale or ISV price list found for any accredited global provider.
- No tender documents or press releases with contract values were found for Pagero, Avalara, EDICOM or Comarch in the UAE.
- No AED-denominated price from any global provider.

---

## 6. Fit for a POS vendor serving many small businesses

### Takeaway
Most global accredited ASPs target large Phase-1 enterprises and ERP landscapes: SAP DRC is for SAP ERP customers, and Comarch, EDICOM and Pagero sell to enterprises. For a multi-tenant SME POS vendor, the best-documented global options are **Avalara** (public API, sandbox, SDKs, webhooks, live billing-platform integrations) and **Qvalia** (explicit ISV embedded, white-label and reseller models, SME pricing, UAE LLC), with **Pagero** as a partner-API option on a quote basis. Storecove fits the architecture best but is not accredited as of Dec 2026.

### Cited Findings
- **SAP:** Offers DRC so "existing and potential SAP customers [can] manage electronic invoicing compliance directly within their ERP environment" — [SAP News](https://news.sap.com/mena/2026/04/uae-ministry-of-finance-approves-sap-as-einvoicing-service-provider/)
- **Sovos:** Targets Phase 1 large businesses and existing Sovos customers — [Sovos PR](https://sovos.com/press-releases/sovos-compliance-network-now-ready-for-uae-e-invoicing-mandate-via-accredited-partner-invoicenow-biz/)
- **ecosio:** Highlights "managed services designed specifically for your SAP ERP environment" — [ecosio (snippet only)](https://ecosio.com/en/blog/the-uae-e-invoicing-mandate/)
- **Qvalia:** Offers "Connect by Qvalia", "Instant access to e-invoicing and orders" for SMBs, and has a UAE company, Qvalia Technologies LLC — [Qvalia UAE](https://qvalia.com/uae-e-invoicing-solutions-peppol-pint-ae/)
- **Local presence:**
  - Avalara: Dubai legal entity and office — [Avalara blog](https://www.avalara.com/us/en/blog/2026/03/uae-e-invoicing-mandate-2026-readiness-asp-pint-ae)
  - Pagero: Pagero Gulf FZ-LLC — [MoF list](https://mof.gov.ae/en/about-us/initiatives/einvoicing/einvoicing-accredited-service-providers-asps/)
  - Comarch: Comarch Middle East FZ LLC, contact e-invoicingme@comarch.com — [MoF list](https://mof.gov.ae/en/about-us/initiatives/einvoicing/einvoicing-accredited-service-providers-asps/)
  - EDICOM: EDICOM Middle East Services; its blog mentions no UAE office — [EDICOM blog](https://edicomgroup.com/blog/united-arab-emirates-electronic-invoicing-project)
  - Storecove: Meydan Free Zone entity — [Storecove blog](https://www.storecove.com/blog/nl/storecove-expands-into-the-uae-strengthening-our-commitment-to-the-gulfs-digital-future/)
- **Existing third-party connectors:** These show that Pagero and Avalara are being integrated by software vendors: an Odoo connector for Pagero — [Odoo app](https://apps.odoo.com/apps/modules/19.0/pandora_uae_einvoice_pagero) — and Zuora and Chargebee for Avalara — [Zuora](https://docs.zuora.com/en/zuora-billing/bill-your-customer/leverage-advanced-capabilities/e-invoicing/country-specific-configurations-management/country-specific-configurations-in-avalara-for-united-arab-emirates/configure-e-invoicing-in-avalara-for-united-arab-emirates), [Chargebee](https://www.chargebee.com/tutorials/avalara-elr-integration-guide)

### Inferences
| Provider | On MoF list (12 Dec 2026) | Public API docs | Explicit ISV/white-label | Public pricing | SME fit (inferred) |
|---|---|---|---|---|---|
| Avalara | Yes (#5) | Yes (SDKs, sandbox, webhooks) | Partner API, used by billing platforms | No | Medium: strong tech fit, enterprise pricing likely |
| Pagero (TR) | Yes (#60) | Yes (partner REST/JSON) | Partner APIs; terms not public | No | Medium: enterprise-oriented |
| Qvalia | Yes (#62) | Partly (JSON API, Partner API) | Yes: embedded, white-label, reseller | Yes (EUR, global) | High on paper; smaller company |
| ecosio / Vertex | Yes (#25) | UAE page only | Not found | No | Low to medium: ERP/SAP focus |
| EDICOM | Yes (#26) | No | Not found | No | Low to medium: enterprise |
| Comarch | Yes (#15) | No | Not found | No | Low to medium: enterprise |
| SAP DRC | Yes (#66) | No (SAP-native) | Not applicable | No | Low: SAP ERP only |
| Fonoa | Yes (#31) | No (UAE) | Not found | No | Unknown |
| Sovos | No (via InvoiceNow Biz #42) | Docs exist, no UAE API detail | No | No | Low: Phase-1 enterprise |
| Storecove | No | Yes (JSON, legal entities, webhooks, sandbox) | ISV-first | Unclear | High architecture fit, but not legally usable yet |
| Basware / Tungsten / Banqup | No | n/a | n/a | n/a | Not eligible (Banqup runs the FTA corner-5 hub) |

- Recommendation inputs for the report writer:
  1. Request partner quotes from Avalara, Pagero and Qvalia, asking specifically about JSON input, multi-tenant sub-accounts, the click-through terms tenants would accept, and webhook events for FTA TDD acceptance.
  2. Watch for Storecove appearing on the MoF list.

### Gaps
- Minimum contract sizes or annual minimums for any global provider: not found.
- Whether any accredited global provider will contract with the POS vendor alone, without each SME tenant signing: not found publicly.
- UAE-based support staffing for each vendor: not verified beyond the existence of local legal entities.
