# Assinafy for Activepieces

`@assinafy/piece-assinafy` connects [Activepieces](https://www.activepieces.com) to [Assinafy](https://www.assinafy.com.br) for document upload, template generation, email/WhatsApp invitations, biometric identity verification, ICP-Brasil A1/A3 certificate signatures, envelopes, embedded signing, contract lifecycle management, signed-file download and webhooks. The authoritative API reference is [api.assinafy.com.br/v1/docs](https://api.assinafy.com.br/v1/docs).

## Install and connect

Install from the Activepieces marketplace, or build this package with `npm install && npm run build` and install `dist/` as a custom piece.

| Connection | Configuration | Runtime authentication |
|---|---|---|
| API Key | Create a key under **My Account → API**, select production or sandbox, and set `account_id` only when the user has multiple workspaces. | `X-Api-Key`; production `https://api.assinafy.com.br/v1`, sandbox `https://sandbox.assinafy.com.br/v1` |
| Assinafy Account (OAuth) | As a workspace owner, register a confidential app under **Integrações → Apps OAuth** with the Activepieces redirect URI, then enter its client ID/secret. The plan must include OAuth applications. | OAuth 2.1 authorization code + PKCE S256, `resource=https://api.assinafy.com.br`, production only |

OAuth requests `documents:read documents:write templates:read templates:write account:read webhooks:write offline_access`. Access tokens last 3,600 seconds; refresh tokens rotate and expire after 30 unused days. The code expires after 60 seconds. Activepieces sends client credentials in the token body and refreshes the connection automatically.

## Complete flows

1. Enable the collection flow first: **New Event (Instant)** with `document_ready` → **Download Document** → storage/CRM update. Route `signer_rejected_document` to the owner. For biometrics also route `signer_identity_review_required` and `signer_identity_review_rejected`; approve/reject reviews in Assinafy.
2. Build the sending flow: source record → **Upload Document** → **Request Signatures** → store `document_id` and `assignment_id` on the source. Or replace the first two actions with **Create Document from Template** and store its `id`; template assignment creation is asynchronous, so use **Get Document** when the assignment is initially null.
3. Map `id` from **Document Signed**, or `document_id` from **New Event**, into **Download Document**. Download `certificated` for the certified PDF; also download `pades` to preserve ICP-Brasil signatures.
4. For contracts, run **Set Contract Terms** after creation, store an external reference, route `document_contract_*` events, use **Find Contracts** to reconcile missed events, and pass the last `updated_at` into writes. Use **Get Related Contracts** for the complete amendment/renewal/termination family.

### Example sending and collection flow

Map the order PDF to `file` in **Upload Document**. Use its returned `id` as `document` in **Request Signatures**. Use one row for a person signing in two capacities.

```json
{"document":"doc_1","signers":[{"full_name":"Maria Silva","email":"maria@example.com","sign_as":"Party","second_sign_as":"Witness"}],"require_scroll_to_end":true}
```

Save `document_id` and `assignment_id` on the order. **Get Signer Capacities** returns two rows with the same `signer_id`. **Get Notification History** tracks the invitation. In the collection flow, look up the order by `document_id` when `document_ready` arrives. Pass that ID and `file_type=certificated` to **Download Document**, upload `file` to storage, and write its link to the order. Use the document ID as the storage key to avoid duplicate files.

For a template, save the returned `id` even when the first status is `uploaded` and `assignment_id` is null. Confirm `assignment_created` or check **Get Document** for `pending_signature`. On `document_processing_failed`, send `detail_error_message` to the owner and stop the flow. A failed document stays linked to its idempotency key.

## Verification, invitations and order

| Piece value | API verification | Notification | Requirements |
|---|---|---|---|
| `email` | `Email` | `Email` | Email; free verification |
| `whatsapp` | `Whatsapp` | `Whatsapp` | WhatsApp; paid-plan channel; workspace pricing |
| `certificate_email` | `DigitalCertificate` | `Email` | ICP-Brasil A1/A3, saved CPF/CNPJ, feature enabled; workspace pricing |
| `certificate_whatsapp` | `DigitalCertificate` | `Whatsapp` | Same plus WhatsApp; workspace pricing |
| `biometric_email` | `IdDocumentFaceMatchBasic` | `Email` | Saved CPF and ID Document + Face Match feature |
| `biometric_whatsapp` | `IdDocumentFaceMatchBasic` | `Whatsapp` | Same plus paid WhatsApp channel |

Notification arrays always contain exactly one compatible method. Certificate signers require `method: "virtual"` and must be alone in their signing step. Editor-only template fields are baked into the PDF and do not make the assignment `collect`; fields owned by signer roles do. If any signer has a `step`, all do, steps start at 1 without gaps, and equal steps sign in parallel. Existing signers are matched by email, or name plus WhatsApp; contact, duplicate, CPF/CNPJ and order checks happen before mutations.

## Actions and complete HTTP requests

Property keys below are the keys used for mapping. Paths are relative to the `/v1` base URL shown above. Empty optional values are omitted. IDs are URL-encoded; workspace IDs are resolved by the connection.

| Action | Inputs | Assinafy request |
|---|---|---|
| Upload Document | `file`, `name?`, `team_id?`, `idempotency_key?` | `POST /accounts/{accountId}/documents`; multipart PDF, DOC, DOCX or ODT `file`, up to 25 MB, optional multipart text field `team_id` |
| Request Signatures | `document`, `signers[]`, `message?`, `expires_at?`, `approvers[]?`, `allow_handoff?`, `copy_receivers[]?`, `reminder?`, `require_scroll_to_end?`, `require_signature_image?`, `hide_signers?`, `hide_signer_count?`, `max_total_credits?`, `idempotency_key?` | `POST /documents/{documentId}/assignments`; `{"method":"virtual","approvers":[{"id":"reviewer_1","verification_method":"Email"}],"allow_handoff":true,"signers":[{"id":"signer_1","verification_method":"Email","notification_methods":["Email"],"step":1,"embedded":false,"sign_as":"Witness"}],"message":"…","expires_at":"ISO-8601","reminder":"weekly","require_scroll_to_end":true,"require_signature_image":true,"hide_signers":true,"hide_signer_count":true,"max_total_credits":1.5,"copy_receiver_ids":["signer-id"]}` |
| Create Document from Template | `template`, dynamic `email/whatsapp/name/cpf/verification/step/embedded_{roleId}`, `field_{fieldId}`, `document_name?`, `message?`, `expires_at?`, `tags[]?`, `team_id?`, `max_total_credits?`, `require_signature_image?`, `hide_signers?`, `hide_signer_count?`, `sign_as?`, `idempotency_key?` | `POST /accounts/{accountId}/templates/{templateId}/documents`; `{"signers":[{"role_id":"…","id":"…","verification_method":"…","notification_methods":["…"],"step":1,"embedded":false,"sign_as":"Seller"}],"editor_fields":[{"field_id":"…","value":"…"}],"name":"…","message":"…","expires_at":"ISO-8601","tags":["…"],"team_id":"team_1","require_signature_image":true,"hide_signers":true,"hide_signer_count":true,"max_total_credits":1.5}` |
| Get Document | `document` | `GET /documents/{documentId}?expand=envelope` |
| Get Signer Capacities | `document` | `GET /documents/{documentId}/signer-capacities` → `[{signer_id,sign_as}]` |
| Get Notification History | `document` | `GET /documents/{documentId}/notification-history` → `[{signer_id,notification_history:[Delivery]}]` |
| Find Documents | `search?`, `status?`, `envelope_id?`, `method?`, `tags?`, `limit?` | paginated `GET /accounts/{accountId}/documents?search=…&status=…&envelope_id=…&method=virtual&tags=tag_1,tag_2&sort=-updated_at` |
| Download Document | `document`, `file_type`, `file_name?` | `GET /documents/{documentId}/download/{original\|certificated\|certificate-page\|bundle\|pades}`; binary response, HTTPS redirects only |
| Resend Signature Request | `document`, `signer` | `GET /documents/{documentId}`, then `PUT /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/resend`; no body |
| Update Signing Deadline | `document`, `expires_at?` | `GET /documents/{documentId}`, then `PUT /documents/{documentId}/assignments/{assignmentId}/reset-expiration`; `{"expires_at":"ISO-8601"}` or `{"expires_at":null}` to remove it |
| Cancel Document | `document` | `PUT /documents/{documentId}/cancel` → `Document` |
| Delete Document | `document`, `unassigned_only?` | `DELETE /documents/{documentId}` with `?unassigned_only=true` when enabled → `[]` |
| Find Signers | `search`, `limit?` | paginated `GET /accounts/{accountId}/signers?search=…` |
| Create Signer | `full_name`, `email?`, `whatsapp?`, `government_id?`, `idempotency_key?` | `POST /accounts/{accountId}/signers`; `{"full_name":"…","email":"name@example.com","whatsapp_phone_number":"+5548999990000","government_id":"39053344705"}` |
| Update Signer | `signer`, `full_name?`, `email?`, `whatsapp?`, `government_id?`, `cancel_previous_links?` | `PUT /accounts/{accountId}/signers/{signerId}` with the nonempty fields above |
| Find Contracts | `search?`, `status[]?`, `counterparty?`, `end_date_from?`, `end_date_to?`, `ending_within_days?`, `external_system?`, `external_id?`, `sort?`, `expand_document?`, `limit?` | paginated `GET /accounts/{accountId}/contracts` with the supplied filters; `status` is comma-separated and `expand=document` is optional |
| Get Contract | `document` | `GET /accounts/{accountId}/documents/{documentId}/contract` |
| Get Related Contracts | `document`, `expand_document?` | `GET /accounts/{accountId}/documents/{documentId}/contract/related` with `?expand=document` when enabled |
| Set Contract Terms | `document`, `terms` | `PUT /accounts/{accountId}/documents/{documentId}/contract`; body is the validated `terms` object below |
| Renew Contract | `document`, `renewal` | `POST /accounts/{accountId}/documents/{documentId}/contract/renew`; `{"term":1,"end_date":"YYYY-MM-DD","value":0\|null,"updated_at":"ISO-8601"\|null}`; `term` or `end_date` is required |
| Terminate Contract | `document`, `reason?`, `updated_at?` | `POST /accounts/{accountId}/documents/{documentId}/contract/terminate`; `{"reason":"…"\|null,"updated_at":"ISO-8601"}` |
| Create Envelope | `envelope` JSON, `idempotency_key?` | `POST /accounts/{accountId}/envelopes`; validated `EnvelopeInput` below; existing signer IDs and processed documents required |
| Find Envelopes | `search?`, `status?` (`open` or `closed`), `limit?` | paginated `GET /accounts/{accountId}/envelopes`; name search, newest first |
| Get Envelope | `envelope` ID | `GET /accounts/{accountId}/envelopes/{envelopeId}` |
| Cancel Envelope | `envelope` ID | `PUT /accounts/{accountId}/envelopes/{envelopeId}/cancel`; no body; notifies recipients of documents it cancels |
| Download Envelope | `envelope` ID, `file_type`, `file_name?` | `GET /accounts/{accountId}/envelopes/{envelopeId}/download/{artifactName}`; ZIP containing documents with the requested artifact |
| Create Embed Session | `document`, `signer` | `GET /documents/{documentId}`, then `POST /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/embed-sessions`; no body |
| Custom API Call | `method`, `url.url`, `queryParams?`, `headers?`, `body_type?`, `body.data?`, `response_is_binary?`, `failsafe?`, `timeout?`, `followRedirects=false` | Any Assinafy path except API-key creation. Credentials are rejected for off-origin URLs; certificate assignments are preflighted. Returns raw `{status,headers,body}`. |

Request Signatures rows use `{full_name?,email?,whatsapp?,government_id?,verification?,step?,embedded?,sign_as?,second_sign_as?}`; copy-recipient rows use `{email,full_name?}`. Template role keys belong in `signers`, and `field_{fieldId}` keys belong in `editor_fields`. For a checkbox field, map a boolean `true`.

To require approval on a paid plan, map contact IDs from **Find Signers** into `approvers`, for example `[{"id":"reviewer_1","verification_method":"Email"}]`. Use distinct contacts who are separate from signers and copy recipients. Verification defaults to `Email` and also accepts `Whatsapp`. Everyone must approve before the first signing step. Track decisions with `document_approved`. On `approval_rejected`, stop the flow and notify the owner.

On paid plans, `allow_handoff: true` lets a verified email or WhatsApp signer transfer signing once. For **Create Envelope**, set it inside `envelope`. The transfer covers the remaining eligible documents and uses the original invitation channel price. Route `signer_handoff` for transfers by a signer and `signer_replaced` for changes by the sender.

**Cancel Document** keeps the files and history and sets `rejected_by_user`. Cancellation and deletion of pending documents notify signers and the owner. Use **Cancel Envelope** for an open envelope. On **Delete Document**, `unassigned_only: true` makes the server refuse deletion of any assigned document with 409 `DocumentAssigned`. A scheduled send that has yet to run leaves the document unassigned.

In **Request Signatures**, `second_sign_as` requires a different first `sign_as`. The action sends two entries with the same ID, verification, channel, step and embedded setting. The person receives one invitation and signs once. Set the boolean `require_scroll_to_end` to require scrolling before signing. The certificate records the signer’s declaration that they scrolled.

Set the boolean `require_signature_image` on a signature request, template or envelope to make each signer create a signature image before signing. An image from an earlier document counts. Digital certificate signers do not need one.

On paid plans, set `hide_signers: true` on a signature request, template or envelope so signers do not see who else signs, approves or receives a copy. Add `hide_signer_count: true` to hide the number of signers too. The workspace, approvers and copy recipients still see the complete document. Digital certificate signers cannot take part. Both options are fixed once sent.

For templates, `sign_as` maps signing role IDs to capacities, for example `{"role_1":"Seller"}`. On envelopes, `signers[].sign_as` applies to every document that signer signs. **Find Documents** matches all comma-separated tag IDs in `tags`. Template creation takes tag names of up to 64 characters.

**Upload Document**, **Create Signer**, **Request Signatures**, **Create Document from Template** and **Create Envelope** send `idempotency_key` in the `Idempotency-Key` header. Use a fresh UUID per intended request. After a lost response, retry with the same key and inputs. Keys are case-sensitive. Send keys never expire and apply per document, per template or per envelope workspace. Upload and signer keys apply per user, workspace and operation while the user is a member. For 409 `IdempotencyKeyInUse`, wait for the first request. For 429 `FreePlanEmailLimit`, respect `Retry-After`. Without a key, read the document before retrying **Request Signatures**.

The optional `sign_as` value describes a signer on the certificate page. It defaults to `Sign`. Get Signer Capacities returns the recorded value. Choices are `Sign`, `Approve`, `Acknowledge`, `Party`, `Witness`, `Intervening`, `Receipt`, `IssuerEndorserGuarantor`, `IssuerEndorserGuarantorSurety`, `Surety`, `PartySurety`, `JointDebtor`, `PartyJointDebtor`, `ContractingParty`, `ContractedParty`, `Landlord`, `Tenant`, `Buyer`, `Seller`, `AttorneyInFact`, `LegalRepresentative`, `Employer`, `Employee`.

Set `reminder` to `daily` or `weekly` for up to five automatic email reminders on a paid plan. Omit it to disable reminders. Set `max_total_credits` to a nonnegative ceiling, including zero for free requests only. A higher cost returns 409 `CreditCeilingExceeded`. All envelope documents must share one team or have no team. A team template always files documents under its own team. Omit `team_id` or name that team. Otherwise an empty team makes the document visible across the workspace.

Deadlines must be at least one hour ahead. `YYYY-MM-DD` means 23:59 UTC; unzoned datetimes mean UTC. Limits are integers 1–100. Uploads are PDF, DOC, DOCX or ODT, max 2,000 pages. Update Signer leaves empty fields unchanged. When it changes an email or WhatsApp number, `cancel_previous_links: true` stops certificate and biometric links already sent to the old contact; the option requires the email or WhatsApp field. Run **Resend Signature Request** to deliver new links. To clear a field, use Custom API Call with an explicit `null` where the API permits clearing. Unix seconds are accepted as numbers or numeric strings. The latest deadline is `2106-02-07T06:28:15Z`. Get Document expands `envelope_id` and `envelope_name`. Lists and webhook payloads leave these fields null.

## Complete response contracts

Dedicated actions unwrap `{status:number,message:string,data:T}`. Downloads store the binary in Activepieces and return a file reference. Custom API Call keeps the raw response. API errors retain HTTP status, message, structured `code`/`errors`, and transport cause. Writes with a transport failure warn that Assinafy may already have received the request.

```text
API error = {status,message,code?,errors?:[{field:string|null,code,message}],data?}
Custom API Call body_type = none | json | raw | form_data
form_data = [{fieldName,fieldType:text|file,textFieldValue?,fileFieldValue?}]
GET /accounts/{accountId}/templates?page=1&per-page=50&search=… → [Template]
Template = {resource,id,team_id,name,document_name,message,status,pages:[TemplatePage],roles:[TemplateRole],tags:[{id,name,color}],default_document_tags:[{id,name,color}],created_at,updated_at}
TemplatePage = DocumentPage + {fields:[{id,field_id,role_id,label,display_settings,created_at,updated_at}]}
TemplateRole = {id,name,assignment_type,created_at,updated_at}
API Tag = {resource,id,name,color,documents_count,templates_count,default_for_templates_count,in_use,created_at,updated_at}
API Document = {resource,id,account_id,team_id,envelope_id?,envelope?:{id,name},template_id,name,status,artifacts,is_closed,signing_url,verification_code,verification_url,decline_reason,declined_by:Signer|null,tags:[{id,name,color}],assignment:Assignment|null,pages:[DocumentPage],has_contract,created_at,updated_at}
Upload Document / Create Document from Template / Get Document / Cancel Document → DocumentOutput
API Assignment = {resource,id,document_id,created_at,sender_email,method,expires_at,message,signers:[AssignmentSigner],copy_receivers,items:[AssignmentItem],summary:AssignmentSummary,signing_urls:[SigningUrl],hide_signers?:true,hide_signer_count?:true}
AssignmentSummary = {signer_count,completed_count,signers}
AssignmentItem = {id,completed,display_settings,field,field_name,page,signer,value}
SigningUrl = {signer_id,url:string|null,embedded:boolean}
DocumentPage = {id,number,width,height,download_url}
API AssignmentSigner = Signer + {verification_method,notification_methods,step,notified,identity_verification_status,completed,notification_history:[Notification]}
Notification = {event,status:sent|delivered|opened|failed,error_code,error_message,sent_at,failed_at}
API Signer = {resource,id,full_name,email,whatsapp_phone_number,government_id,language,has_accepted_terms}
DocumentOutput = {id,name,status,status_label,is_closed,has_contract,account_id,team_id,envelope_id,envelope_name,template_id,page_count,tags,available_files,signing_url,verification_code,verification_url,decline_reason,declined_by_name,declined_by_email,created_at,updated_at,assignment_id,signature_method,expires_at,signer_count,signed_count,signer_emails,signers:[AssignmentSignerOutput]}
Delivery = Notification + {delivered_at,opened_at}
AssignmentSignerOutput = {id,full_name,email,whatsapp_phone_number,step,verification_method,notified,notification_method,identity_verification_status,signed,signing_url,embedded}
Request Signatures / Update Signing Deadline = {document_id,message,sender_email,assignment_id,signature_method,expires_at,signer_count,signed_count,signer_emails,signers:[AssignmentSignerOutput]}
Find Signers = [SignerOutput]    Find Documents = [DocumentOutput]
Find Contracts = [Contract]      Find Envelopes = [Envelope]
Create/Update Signer → SignerOutput = {id,full_name,email,whatsapp_phone_number,has_accepted_terms} (CPF/CNPJ intentionally omitted from piece output)
Download = {file,file_name,file_type,size_bytes,document_id,document_name,document_status}
Resend API = {is_sent,document_id,signer_id} → {sent,document_id,assignment_id,signer_id}; Delete = {deleted,document_id}
```

Contract reads/writes return the API `data` unchanged, preserving nulls, nested objects and future fields:

```text
Get Contract / Set Contract Terms → Contract | Amendment
Get Related Contracts → Contract + {amendments:[Amendment]}
Renew Contract / Terminate Contract → Contract
Contract = {resource,document_id,status,counterparty_name,counterparty_taxpayer_id,value,currency,start_date,end_date,auto_renew,renewal_term_months,notice_period_days,term,owner_id,metadata,external_references:[{system,id}],document?,amendments?:[Amendment],created_at,updated_at}
Amendment = {resource,document_id,document_name,parent_document_id,relation_type,number,status,document_status,apply_error,currency,terms,changes,applied_at,created_at,updated_at}
terms input = {status?,counterparty_name?,counterparty_taxpayer_id?,value?,currency?,start_date?,end_date?,auto_renew?,renewal_term_months?,notice_period_days?,owner_id?,metadata?,external_references?,parent_document_id?,relation_type?,updated_at?}; explicit null clears API-supported fields.
```

## Envelopes and embedded signing

Envelope flow: upload each PDF → wait with **Get Document** until every status is `metadata_ready` with no assignment → **Find/Create Signer** → **Create Envelope** → store its `id` and document IDs. Collect each `document_ready` event separately. **Get Envelope** reports counts per document status; **Download Envelope** can return a partial archive while other documents are still unsigned. **Cancel Envelope** cancels only cancellable documents; certified or fully signed documents remain intact.

Embedded flow: configure an allowed origin in Assinafy → set `embedded: true` on a Request Signatures row, `embedded_{roleId}: true` on a template role, or an envelope signer → **Create Embed Session** when the recipient opens your app → load `url` in an iframe within five minutes. Each URL is single-use. Email/WhatsApp verification and the normal invitation still apply; certificates and biometrics cannot be embedded. The signer access code is exchanged only by Assinafy's embed page. Origin management and session creation require an API key connection. An absent signing-URL entry leaves the flattened `embedded` field null, including signers whose turn has not started.

```text
EnvelopeInput = {name, message?:string|null, max_total_credits?:number>=0|null, allow_handoff?:boolean|null, require_signature_image?:boolean|null, hide_signers?:boolean|null, hide_signer_count?:boolean|null, reminder?:daily|weekly|null, signers:[{id,verification_method?:Email|Whatsapp|DigitalCertificate|IdDocumentFaceMatchBasic,notification_methods?:[Email|Whatsapp],embedded?:boolean,sign_as?:string|null}], documents:[EnvelopeDocumentInput]}
EnvelopeDocumentInput = {id, signer_ids:[id], method?:virtual|collect, entries?:[{page_id,fields:[{signer_id,field_id,field_name?:string|null,field_required?:boolean|null,display_settings:{left,top,width,height,fontSize,fontFamily?,backgroundColor?}}]}], expires_at?:ISO-string|Unix-seconds|null, copy_receiver_ids?:[id]}
Envelope = {resource?,id,name,message,team_id,documents:[{id,position,name,status,artifacts:{artifactName:url},signers:[{id,full_name,email,whatsapp_phone_number,completed,signed_at}]}],counts:{status:count}|null,signing_urls:[{signer_id,url:string|null,embedded:boolean}],created_at}
Cancel Envelope = [{id,status,cancelled:boolean}]
Download Envelope = {file,file_name,file_type,size_bytes,envelope_id}
Create Embed Session = {url,expires_at}
CostEstimate = {documents,credits,needs_extra_document,extra_document_cost,total_credits,breakdown:[{code,name,cost,quantity,unit_cost}],document_balance,credit_balance,has_sufficient_resources,blocking_reason,message}
DocumentActivity = {id,event,message,payload:object|array|null,origin:{ip,location?,"user-agent"}|null,created_at}
```

Creation accepts 1–20 unique documents and 1–20 unique signers, with every signer assigned to a document. No signing steps: everyone starts together. Certificate signers must be alone on each virtual document. Collect fields must cover exactly that document's signers; geometry is in 150-DPI page pixels and must fit inside the page. `field_name` and `field_required` replace the field definition's name and requirement on that document only. Embedded signing and envelopes require their respective plan features. Use the cost estimate and optional `max_total_credits` ceiling for workspace pricing; an accepted request does not guarantee notification delivery. Use **Get Notification History** on the first document used to invite the signer. Both signer lookup actions return `[]` before sending. An opening may reflect a link scanner. Wait for `document_ready` before collecting the certified file.

Additional operations use **Custom API Call**, with `followRedirects=false` and the workspace ID in the path. `E` below is `/accounts/{accountId}/envelopes`, `O` is `/accounts/{accountId}/embed-origins`; responses retain `{status,headers,body:{status,message,data}}`.

| Operation | Method/path and complete body | `data` |
|---|---|---|
| Estimate request | `POST /documents/{documentId}/assignments/estimate-cost`, `{method:"virtual",signers:[{verification_method,notification_methods}]}` | `CostEstimate` |
| Estimate template | `POST /accounts/{accountId}/templates/{templateId}/documents/estimate-cost`, `{signers:[{role_id,verification_method?,notification_methods?,sign_as?}]}` | `CostEstimate` |
| Estimate reminder | `POST /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/estimate-resend-cost` / `POST E/{id}/signers/{signerId}/estimate-resend-cost` | `{total,breakdown:[{code,name,cost}],credit_balance,has_sufficient_credits}` |
| Move to team | `PUT /documents/{documentId}/team` / `PUT E/{id}/team`, `{team_id:string\|null}` | `Document` / `Envelope` |
| Estimate envelope | `POST E/estimate-cost`, `EnvelopeInput` | `CostEstimate`; no send or charge |
| Rename/reorder | `PATCH E/{id}`, `{name?,message?:string\|null,document_ids?:[every-current-document-id]}` | `Envelope` |
| Add document | `POST E/{id}/documents`, `EnvelopeDocumentInput` plus optional `max_total_credits` | `Envelope`; existing envelope signers only |
| Remove document | `DELETE E/{id}/documents/{documentId}`, no body | `Envelope`; removed document is cancelled |
| Remind signer | `PUT E/{id}/signers/{signerId}/resend`, no body | `{is_sent,envelope_id,signer_id}` |
| Activities | `GET E/{id}/activities?page=1&per-page=50`, no body | `[DocumentActivity + {document_id,document_name}]` |
| Delete envelope | `DELETE E/{id}`, no body, only after all documents close | `[]`; documents are retained |
| Allowed origins | `GET O`; `POST O` or `PUT O/{originId}` with `{origin:"https://app.example.com"}`; `DELETE O/{originId}` | list/object `{id,origin,created_at}`; deletion `[]` |

### Scheduling with Custom API Call

Use `S = /accounts/{accountId}/scheduled-sends` and the `documents:write` OAuth scope. Schedule one hour to 90 days ahead on an eligible plan. Each signing deadline must be at least two hours after `send_at`. Scheduling ignores `Idempotency-Key`, so check the list before retrying. Only pending sends can be cancelled or sent early. If the daily email limit delays a send, check `next_attempt_at`.

```text
POST /documents/{documentId}/scheduled-sends = Request Signatures HTTP body + {send_at:ISO-8601|Unix} → ScheduledSend
POST S = EnvelopeInput + {send_at:ISO-8601|Unix} → ScheduledSend
GET S?document_id=doc_1&page=1&per-page=50 → [ScheduledSend]
PUT S/{id}/cancel or PUT S/{id}/send (no body) → ScheduledSend
ScheduledSend = {resource,id,type:assignment|envelope,document_ids,status:pending|processing|sent|cancelled|failed,send_at,next_attempt_at,assignment_id,envelope_id,failure_reason,created_at,processed_at}
```

## Triggers and webhook payloads

**Document Signed** polls certificated documents, reads `/documents/{id}/activities`, emits each completion once, and returns the flattened document plus the Activepieces dedupe key. It uses a 10-minute lookback, resumes paginated backlogs, and does not treat authorization failures as completions.

**New Event (Instant)** registers `/accounts/{accountId}/webhooks/endpoints` (one slot, up to three on paid plans), or falls back to the legacy subscription endpoints when endpoint listing returns 404. It stores a random URL token and Standard Webhooks `whsec_…` secret, verifies `webhook-id`, `webhook-timestamp`, raw-body HMAC-SHA256 and a five-minute tolerance, dedupes by webhook ID/body ID, and deletes only its own endpoint on disable. **Replace Existing Webhook** reuses the oldest endpoint when slots are full.

Selectable events: `document_ready`, `document_expiring`, `document_expired`, `document_contract_updated`, `document_contract_renewal_notice`, `document_contract_expiring`, `document_contract_expired`, `document_contract_renewed`, `document_contract_terminated`, `document_contract_amended`, `document_contract_amendment_updated`, `document_approved`, `approval_rejected`, `signer_handoff`, `signer_replaced`, `signer_signed_document`, `signer_rejected_document`, `user_rejected_document`, `signer_viewed_document`, `signature_requested`, `signature_reminder_sent`, `signature_request_delivered`, `signature_request_opened`, `signature_request_delivery_failed`, `assignment_created`, `document_uploaded`, `document_metadata_ready`, `document_prepared`, `document_processing_failed`, `signer_created`, `signer_email_verified`, `signer_whatsapp_verified`, `signer_data_confirmed`, `signer_identity_verified`, `signer_identity_verification_failed`, `signer_identity_review_required`, `signer_identity_review_approved`, `signer_identity_review_rejected`, `template_created`, `template_processed`, `template_processing_failed`.

```text
Webhook body = {id,event,message,payload,origin,created_at,subject,object,account_id}; body timestamps are Unix seconds.
New Event inputs = {events:[event],notification_email?,replace_existing?}
POST /accounts/{accountId}/webhooks/endpoints, PUT /accounts/{accountId}/webhooks/endpoints/{endpointId} = {name:"Activepieces",url,email,events,is_active:true,signing_enabled:true}
WebhookEndpoint = {resource,id,name,url,email,events,is_active,signing_enabled,is_held,held_since,created_at,updated_at,secret?}
Document Signed inputs = {} → DocumentOutput
New Event output = {event_id,event,message,occurred_at,account_id,actor_type,actor_id,actor_name,actor_email,object_type,object_id,object_name,detail_<every payload key>,document_<every flattened document key>}; nested detail values are JSON strings.
```

## OAuth protocol payloads

Discovery: issuer `https://auth.assinafy.com.br`; authorization endpoint `/oauth/authorize`; token endpoint `https://api.assinafy.com.br/v1/oauth/token`. Activepieces validates `state`, uses the registered HTTPS callback and sends:

```text
Authorize query = {response_type:"code",client_id,redirect_uri,scope,state,code_challenge,code_challenge_method:"S256",resource:"https://api.assinafy.com.br"}
Authorization-code token body = {grant_type:"authorization_code",code,redirect_uri,code_verifier,client_id,client_secret,resource:"https://api.assinafy.com.br"}
Refresh body = {grant_type:"refresh_token",refresh_token,client_id,client_secret,resource:"https://api.assinafy.com.br"}
Token response = {access_token,token_type:"Bearer",expires_in:3600,refresh_token,scope}; refresh tokens rotate, so replace the stored token atomically.
OAuth error = {error,error_description}; API authorization failures use the normal envelope and may include WWW-Authenticate insufficient_scope.
```

## Contract rules and statuses

Contract dates are real `YYYY-MM-DD` values from year 1000; end ≥ start. Value is 0–9,999,999,999,999.99 with ≤2 decimals; renewal months 1–600; notice/ending days 0–3650; metadata has ≤50 keys matching `[A-Za-z0-9_.-]{1,40}` and text ≤500 characters; external references have ≤20 `{system,id}` pairs. Status is `draft|active|expired|terminated`; relation is `amendment|renewal|termination`. A stale `updated_at` returns 409. Preserve the original renewal `term`/date when retrying so a response loss cannot renew twice.

Document statuses: `uploading`, `uploaded`, `metadata_processing`, `metadata_ready`, `pending_signature`, `pending_identity_review`, `certificating`, `certificated`, `rejected_by_signer`, `rejected_by_user`, `expired`, `failed`. Only `metadata_ready`, `pending_signature`, `pending_identity_review`, declined/cancelled, expired and failed documents are deletable.

## Development and release

```sh
npm install
npm run lint && npm run typecheck && npm run test:coverage
npm run licenses && npm run build
npm publish ./dist --dry-run
```

Unit tests block real network access. Opt-in suites: `ASSINAFY_LIVE=1 ASSINAFY_API_KEY=… npm run test:live`, `npm run test:production`, and read-only `npm run test:oauth`; see `test/live.test.ts` for optional send/webhook flags and cleanup behavior. Node.js 26 LTS is used for development/publishing; Node.js 24 remains supported and is the bundle target. Publishing uses an annotated `piece-assinafy-vX.Y.Z` tag after version/changelog/license checks.

## License

MIT; bundled third-party notices are in [LICENSE](LICENSE).
