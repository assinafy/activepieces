# Assinafy para Activepieces

`@assinafy/piece-assinafy` conecta o [Activepieces](https://www.activepieces.com) à [Assinafy](https://www.assinafy.com.br) para upload de documentos, geração por modelo, convites por e-mail/WhatsApp, verificação biométrica, assinaturas com certificado ICP-Brasil A1/A3, envelopes, assinatura incorporada, gestão do ciclo de contratos, download e webhooks. A referência oficial é [api.assinafy.com.br/v1/docs](https://api.assinafy.com.br/v1/docs).

## Instalação e conexão

Instale pelo marketplace do Activepieces ou execute `npm install && npm run build` e instale `dist/` como piece personalizada.

| Conexão | Configuração | Autenticação em execução |
|---|---|---|
| API Key | Crie a chave em **Minha Conta → API**, escolha produção ou sandbox e informe `account_id` apenas se o usuário tiver vários workspaces. | `X-Api-Key`; produção `https://api.assinafy.com.br/v1`, sandbox `https://sandbox.assinafy.com.br/v1` |
| Assinafy Account (OAuth) | Como proprietário do espaço de trabalho, cadastre um app confidencial em **Integrações → Apps OAuth** com a URI de redirecionamento do Activepieces e informe client ID/secret. O plano precisa incluir aplicativos OAuth. | Authorization Code OAuth 2.1 + PKCE S256, `resource=https://api.assinafy.com.br`, somente produção |

O OAuth solicita `documents:read documents:write templates:read templates:write account:read webhooks:write offline_access`. Access tokens duram 3.600 segundos; refresh tokens giram e expiram após 30 dias sem uso. O código expira em 60 segundos. O Activepieces envia as credenciais do cliente no corpo do token e renova a conexão automaticamente.

## Fluxos completos

1. Ative primeiro o fluxo coletor: **New Event (Instant)** com `document_ready` → **Download Document** → atualização do storage/CRM. Encaminhe `signer_rejected_document` ao responsável. Para biometria, encaminhe também `signer_identity_review_required` e `signer_identity_review_rejected`; aprove/rejeite a análise na Assinafy.
2. Monte o envio: registro de origem → **Upload Document** → **Request Signatures** → grave `document_id` e `assignment_id` na origem. Ou substitua as duas ações por **Create Document from Template** e grave `id`; a assignment do modelo é assíncrona, portanto use **Get Document** quando ela vier inicialmente nula.
3. Mapeie `id` de **Document Signed**, ou `document_id` de **New Event**, em **Download Document**. Baixe `certificated` para o PDF certificado e também `pades` para preservar assinaturas ICP-Brasil.
4. Para contratos, execute **Set Contract Terms** após a criação, guarde uma referência externa, trate eventos `document_contract_*`, use **Find Contracts** para reconciliar eventos perdidos e envie o último `updated_at` nas escritas. **Get Related Contracts** retorna toda a família de aditivos, renovações e encerramentos.

### Exemplo de envio e recebimento

No fluxo de envio, mapeie o PDF para `file` em **Upload Document**. Use o `id` retornado como `document` em **Request Signatures**. Para o mesmo signatário em duas qualificações, use uma única linha.

```json
{"document":"doc_1","signers":[{"full_name":"Maria Silva","email":"maria@example.com","sign_as":"Party","second_sign_as":"Witness"}],"require_scroll_to_end":true}
```

Guarde `document_id` e `assignment_id` junto ao pedido. **Get Signer Capacities** retorna duas linhas com o mesmo `signer_id`. **Get Notification History** mostra a entrega do convite. No fluxo de recebimento, localize o pedido por `document_id` quando chegar `document_ready`. Passe esse ID e `file_type=certificated` para **Download Document**, grave `file` no armazenamento e salve o link no pedido. Use o ID do documento para evitar arquivos duplicados.

No envio por modelo, o primeiro retorno pode trazer `uploaded` e `assignment_id: null`. Guarde o `id`. Confirme `assignment_created` ou consulte **Get Document** até aparecer `pending_signature`. Em `document_processing_failed`, encaminhe `detail_error_message` ao responsável e interrompa o fluxo. Um documento com falha continua vinculado à chave de idempotência.

## Verificação, convite e ordem

| Valor da piece | Verificação da API | Notificação | Requisitos |
|---|---|---|---|
| `email` | `Email` | `Email` | E-mail; verificação gratuita |
| `whatsapp` | `Whatsapp` | `Whatsapp` | WhatsApp; canal de plano pago, preço do workspace |
| `certificate_email` | `DigitalCertificate` | `Email` | ICP-Brasil A1/A3, CPF/CNPJ salvo, recurso ativo, preço do workspace |
| `certificate_whatsapp` | `DigitalCertificate` | `Whatsapp` | O mesmo mais WhatsApp; preço do workspace total |
| `biometric_email` | `IdDocumentFaceMatchBasic` | `Email` | CPF salvo e recurso ID Document + Face Match |
| `biometric_whatsapp` | `IdDocumentFaceMatchBasic` | `Whatsapp` | O mesmo mais o canal pago de WhatsApp |

O array de notificação contém exatamente um método compatível. Certificados exigem `method: "virtual"` e o signatário sozinho na etapa. Campos apenas de Editor são gravados no PDF e não tornam a assignment `collect`; campos de papéis signatários tornam. Se algum signatário usa `step`, todos usam, começando em 1 sem lacunas; etapas iguais assinam em paralelo. Signatários existentes são localizados por e-mail, ou nome mais WhatsApp; contatos, duplicidades, CPF/CNPJ e ordem são validados antes de alterações.

## Ações e requisições HTTP completas

As chaves abaixo são usadas no mapeamento. Os caminhos são relativos à URL-base `/v1` mostrada acima. Valores opcionais vazios são omitidos. IDs são codificados na URL; o workspace é resolvido pela conexão.

| Ação | Entradas | Requisição para a Assinafy |
|---|---|---|
| Upload Document | `file`, `name?`, `team_id?`, `idempotency_key?` | `POST /accounts/{accountId}/documents`; `file` multipart em PDF, DOC, DOCX ou ODT, máximo 25 MB, campo multipart opcional `team_id` |
| Request Signatures | `document`, `signers[]`, `message?`, `expires_at?`, `approvers[]?`, `allow_handoff?`, `copy_receivers[]?`, `reminder?`, `require_scroll_to_end?`, `require_signature_image?`, `hide_signers?`, `hide_signer_count?`, `max_total_credits?`, `idempotency_key?` | `POST /documents/{documentId}/assignments`; `{"method":"virtual","approvers":[{"id":"reviewer_1","verification_method":"Email"}],"allow_handoff":true,"signers":[{"id":"signer_1","verification_method":"Email","notification_methods":["Email"],"step":1,"embedded":false,"sign_as":"Witness"}],"message":"…","expires_at":"ISO-8601","reminder":"weekly","require_scroll_to_end":true,"require_signature_image":true,"hide_signers":true,"hide_signer_count":true,"max_total_credits":1.5,"copy_receiver_ids":["signer-id"]}` |
| Create Document from Template | `template`, `email/whatsapp/name/cpf/verification/step/embedded_{roleId}`, `field_{fieldId}`, `document_name?`, `message?`, `expires_at?`, `tags[]?`, `team_id?`, `max_total_credits?`, `require_signature_image?`, `hide_signers?`, `hide_signer_count?`, `sign_as?`, `idempotency_key?` | `POST /accounts/{accountId}/templates/{templateId}/documents`; `{"signers":[{"role_id":"…","id":"…","verification_method":"…","notification_methods":["…"],"step":1,"embedded":false,"sign_as":"Seller"}],"editor_fields":[{"field_id":"…","value":"…"}],"name":"…","message":"…","expires_at":"ISO-8601","tags":["…"],"team_id":"team_1","require_signature_image":true,"hide_signers":true,"hide_signer_count":true,"max_total_credits":1.5}` |
| Get Document | `document` | `GET /documents/{documentId}?expand=envelope` |
| Get Signer Capacities | `document` | `GET /documents/{documentId}/signer-capacities` → `[{signer_id,sign_as}]` |
| Get Notification History | `document` | `GET /documents/{documentId}/notification-history` → `[{signer_id,notification_history:[Delivery]}]` |
| Find Documents | `search?`, `status?`, `envelope_id?`, `method?`, `tags?`, `limit?` | `GET /accounts/{accountId}/documents?search=…&status=…&envelope_id=…&method=virtual&tags=tag_1,tag_2&sort=-updated_at`, paginado |
| Download Document | `document`, `file_type`, `file_name?` | `GET /documents/{documentId}/download/{original\|certificated\|certificate-page\|bundle\|pades}`; resposta binária, somente redirecionamentos HTTPS |
| Resend Signature Request | `document`, `signer` | `GET /documents/{documentId}` e `PUT /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/resend`; sem corpo |
| Update Signing Deadline | `document`, `expires_at?` | `GET /documents/{documentId}` e `PUT /documents/{documentId}/assignments/{assignmentId}/reset-expiration`; `{"expires_at":"ISO-8601"}` ou `{"expires_at":null}` para remover |
| Cancel Document | `document` | `PUT /documents/{documentId}/cancel` → `Document` |
| Delete Document | `document`, `unassigned_only?` | `DELETE /documents/{documentId}` com `?unassigned_only=true` quando ativado → `[]` |
| Find Signers | `search`, `limit?` | `GET /accounts/{accountId}/signers?search=…`, paginado |
| Create Signer | `full_name`, `email?`, `whatsapp?`, `government_id?`, `idempotency_key?` | `POST /accounts/{accountId}/signers`; `{"full_name":"…","email":"nome@example.com","whatsapp_phone_number":"+5548999990000","government_id":"39053344705"}` |
| Update Signer | `signer`, `full_name?`, `email?`, `whatsapp?`, `government_id?`, `cancel_previous_links?` | `PUT /accounts/{accountId}/signers/{signerId}` com os campos não vazios acima |
| Find Contracts | `search?`, `status[]?`, `counterparty?`, `end_date_from?`, `end_date_to?`, `ending_within_days?`, `external_system?`, `external_id?`, `sort?`, `expand_document?`, `limit?` | `GET /accounts/{accountId}/contracts`, paginado, com filtros; `status` separado por vírgulas e `expand=document` opcional |
| Get Contract | `document` | `GET /accounts/{accountId}/documents/{documentId}/contract` |
| Get Related Contracts | `document`, `expand_document?` | `GET /accounts/{accountId}/documents/{documentId}/contract/related` com `?expand=document` opcional |
| Set Contract Terms | `document`, `terms` | `PUT /accounts/{accountId}/documents/{documentId}/contract`; corpo é `terms` validado abaixo |
| Renew Contract | `document`, `renewal` | `POST /accounts/{accountId}/documents/{documentId}/contract/renew`; `{"term":1,"end_date":"YYYY-MM-DD","value":0\|null,"updated_at":"ISO-8601"\|null}`; `term` ou `end_date` obrigatório |
| Terminate Contract | `document`, `reason?`, `updated_at?` | `POST /accounts/{accountId}/documents/{documentId}/contract/terminate`; `{"reason":"…"\|null,"updated_at":"ISO-8601"}` |
| Custom API Call | `method`, `url.url`, `queryParams?`, `headers?`, `body_type?`, `body.data?`, `response_is_binary?`, `failsafe?`, `timeout?`, `followRedirects=false` | Qualquer caminho da Assinafy exceto criação de chave de API. Credenciais são recusadas para outra origem; assignments com certificado são pré-validadas. Retorna `{status,headers,body}` bruto. |

Linhas de Request Signatures usam `{full_name?,email?,whatsapp?,government_id?,verification?,step?,embedded?,sign_as?,second_sign_as?}`; destinatários de cópia usam `{email,full_name?}`. Chaves dos papéis do template ficam em `signers`, e `field_{fieldId}` em `editor_fields`. Para um campo de caixa de seleção, mapeie um booleano `true`.

Para exigir aprovação em um plano pago, mapeie os IDs de **Find Signers** em `approvers`, por exemplo `[{"id":"reviewer_1","verification_method":"Email"}]`. Use contatos distintos dos signatários e destinatários de cópia. A verificação aceita `Email` por padrão ou `Whatsapp`. Todos precisam aprovar antes da primeira etapa. Use `document_approved` para acompanhar as decisões e `approval_rejected` para avisar o responsável e interromper o envio.

Em planos pagos, `allow_handoff: true` permite que um signatário verificado por e-mail ou WhatsApp transfira a assinatura uma vez. Em **Create Envelope**, defina a opção em `envelope`. A transferência inclui os documentos pendentes elegíveis e usa o preço do canal original. `signer_handoff` indica transferência pelo signatário e `signer_replaced` indica substituição pelo remetente.

**Cancel Document** mantém os arquivos e o histórico. O status passa a `rejected_by_user`. O cancelamento e a exclusão de um documento pendente avisam os signatários e o proprietário. Use **Cancel Envelope** para um envelope aberto. Em **Delete Document**, `unassigned_only: true` protege qualquer documento com solicitação de assinatura e retorna 409 `DocumentAssigned`. Um envio agendado ainda não executado não protege o documento.

Em **Request Signatures**, `second_sign_as` exige um `sign_as` diferente. A ação envia duas entradas com o mesmo ID, método, canal, etapa e opção de incorporação. A pessoa recebe um convite e assina uma vez. `require_scroll_to_end` aceita um booleano e exige rolagem até o fim quando ativado.

O booleano `require_signature_image`, em solicitações, modelos ou envelopes, exige que cada signatário crie uma imagem de assinatura antes de assinar. Uma imagem criada para um documento anterior é aceita. Quem assina com certificado digital não precisa de uma.

Em planos pagos, `hide_signers: true` em solicitações, modelos ou envelopes impede que os signatários vejam quem mais assina, aprova ou recebe cópia. Com `hide_signer_count: true`, o número de signatários também fica oculto. O espaço de trabalho, os aprovadores e os destinatários de cópia continuam vendo o documento completo. As opções não aceitam signatários com certificado digital e não mudam após o envio.

Em modelos, `sign_as` associa IDs de papéis a qualificações, por exemplo `{"role_1":"Seller"}`. Em envelopes, use `signers[].sign_as` para todos os documentos daquele signatário. **Find Documents** filtra por todos os IDs em `tags`, separados por vírgula. Na criação por modelo, `tags` contém nomes de até 64 caracteres.

**Upload Document**, **Create Signer**, **Request Signatures**, **Create Document from Template** e **Create Envelope** enviam `idempotency_key` no cabeçalho `Idempotency-Key`. Use um UUID novo por solicitação e repita a mesma chave e os mesmos dados após perda de resposta. A chave diferencia maiúsculas de minúsculas. Nos envios, ela não expira e o escopo é o documento, o modelo ou o espaço de trabalho do envelope. Em uploads e signatários, o escopo é o usuário, o espaço de trabalho e a operação, enquanto o usuário for membro. Para 409 `IdempotencyKeyInUse`, aguarde a primeira requisição. Para 429 `FreePlanEmailLimit`, respeite `Retry-After`. Sem uma chave, consulte o documento antes de repetir **Request Signatures**.

O campo opcional `sign_as` indica o papel na página de certificação. O padrão é `Sign`. Get Signer Capacities retorna o valor registrado. As opções são `Sign`, `Approve`, `Acknowledge`, `Party`, `Witness`, `Intervening`, `Receipt`, `IssuerEndorserGuarantor`, `IssuerEndorserGuarantorSurety`, `Surety`, `PartySurety`, `JointDebtor`, `PartyJointDebtor`, `ContractingParty`, `ContractedParty`, `Landlord`, `Tenant`, `Buyer`, `Seller`, `AttorneyInFact`, `LegalRepresentative`, `Employer`, `Employee`.

Use `reminder` com `daily` ou `weekly` para até cinco lembretes por e-mail em plano pago. Omita o campo para desativá-los. Use `max_total_credits` para limitar o custo, inclusive zero para aceitar apenas solicitações gratuitas. Custo superior retorna 409 `CreditCeilingExceeded`. Os documentos de um envelope devem pertencer à mesma equipe ou ficar sem equipe. Um modelo de equipe mantém a equipe de origem. Omita `team_id` ou indique essa equipe. Nos demais casos, sem equipe, todo o espaço de trabalho vê o documento.

Prazos devem estar ao menos uma hora no futuro. `YYYY-MM-DD` significa 23:59 UTC; data/hora sem fuso usa UTC. Limites são inteiros 1–100. Arquivos PDF, DOC, DOCX e ODT têm no máximo 2.000 páginas. Update Signer mantém campos vazios. Ao trocar o e-mail ou o WhatsApp, `cancel_previous_links: true` desativa os links de certificado e biometria já enviados ao contato antigo; a opção exige o campo de e-mail ou WhatsApp. Use **Resend Signature Request** para entregar os novos links. Para limpar um campo, use Custom API Call com `null` explícito onde a API permitir. Aceita segundos Unix como número ou texto numérico. O prazo máximo é `2106-02-07T06:28:15Z`. Get Document preenche `envelope_id` e `envelope_name`. Nas listas e nos webhooks esses campos ficam nulos.

## Contratos completos de resposta

As ações extraem `data` de `{status:number,message:string,data:T}`. Downloads gravam os bytes no Activepieces e retornam uma referência ao arquivo. Custom API Call preserva a resposta bruta. Erros preservam status HTTP, mensagem, `code`/`errors` estruturados e causa de transporte. Falha de transporte numa escrita avisa que a Assinafy pode já ter recebido a requisição.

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
Create/Update Signer → SignerOutput = {id,full_name,email,whatsapp_phone_number,has_accepted_terms} (CPF/CNPJ omitido intencionalmente da saída)
Download = {file,file_name,file_type,size_bytes,document_id,document_name,document_status}
Resend API = {is_sent,document_id,signer_id} → {sent,document_id,assignment_id,signer_id}; Delete = {deleted,document_id}
```

Operações de contrato retornam `data` da API sem alteração, preservando nulos, objetos aninhados e novos campos:

```text
Get Contract / Set Contract Terms → Contract | Amendment
Get Related Contracts → Contract + {amendments:[Amendment]}
Renew Contract / Terminate Contract → Contract
Contract = {resource,document_id,status,counterparty_name,counterparty_taxpayer_id,value,currency,start_date,end_date,auto_renew,renewal_term_months,notice_period_days,term,owner_id,metadata,external_references:[{system,id}],document?,amendments?:[Amendment],created_at,updated_at}
Amendment = {resource,document_id,document_name,parent_document_id,relation_type,number,status,document_status,apply_error,currency,terms,changes,applied_at,created_at,updated_at}
terms = {status?,counterparty_name?,counterparty_taxpayer_id?,value?,currency?,start_date?,end_date?,auto_renew?,renewal_term_months?,notice_period_days?,owner_id?,metadata?,external_references?,parent_document_id?,relation_type?,updated_at?}; null explícito limpa campos aceitos pela API.
```

## Envelopes e assinatura incorporada

Envie cada PDF e aguarde `metadata_ready`, sem assignment. Resolva os signatários com Find/Create Signer e use **Create Envelope**. Armazene o ID do envelope e de cada documento; cada `document_ready` continua individual. **Get Envelope** retorna contagens por status. **Download Envelope** pode conter só os documentos já certificados. **Cancel Envelope** notifica destinatários e cancela apenas os documentos ainda canceláveis.

Para incorporar a assinatura: configure uma origem permitida → envie `embedded: true` na linha do signatário ou `embedded_{roleId}: true` no template → **Create Embed Session** quando o destinatário abrir sua aplicação → carregue `url` num iframe em até cinco minutos. Cada URL funciona uma vez. Exige a funcionalidade Embed e verificação Email/Whatsapp; biometria e certificado não são compatíveis. O convite e a verificação continuam necessários. Gerenciar origens e criar sessões exige uma conexão por chave de API. A saída `embedded` é null quando não há entrada do signatário em `signing_urls`.

| Ação | Entradas | Requisição/saída |
|---|---|---|
| Create Envelope | `envelope` JSON, `idempotency_key?` | `POST /accounts/{accountId}/envelopes` → `Envelope` |
| Find Envelopes | `search?`, `status?:open\|closed`, `limit?:1–100` | `GET /accounts/{accountId}/envelopes` paginado → `[Envelope]` |
| Get Envelope | `envelope` ID | `GET /accounts/{accountId}/envelopes/{id}` → `Envelope` |
| Cancel Envelope | `envelope` ID | `PUT /accounts/{accountId}/envelopes/{id}/cancel` → `[{id,status,cancelled}]` |
| Download Envelope | `envelope` ID, `file_type`, `file_name?` | `GET /accounts/{accountId}/envelopes/{id}/download/{artifactName}` → `{file,file_name,file_type,size_bytes,envelope_id}` |
| Create Embed Session | `document`, `signer` | Lê o documento e faz `POST /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/embed-sessions` → `{url,expires_at}` |

```text
EnvelopeInput = {name,message?:string|null,max_total_credits?:number>=0|null,allow_handoff?:boolean|null,require_signature_image?:boolean|null,hide_signers?:boolean|null,hide_signer_count?:boolean|null,reminder?:daily|weekly|null,signers:[{id,verification_method?:Email|Whatsapp|DigitalCertificate|IdDocumentFaceMatchBasic,notification_methods?:[Email|Whatsapp],embedded?:boolean,sign_as?:string|null}],documents:[EnvelopeDocumentInput]}
EnvelopeDocumentInput = {id,signer_ids:[id],method?:virtual|collect,entries?:[{page_id,fields:[{signer_id,field_id,field_name?:string|null,field_required?:boolean|null,display_settings:{left,top,width,height,fontSize,fontFamily?,backgroundColor?}}]}],expires_at?:ISO-string|segundos-Unix|null,copy_receiver_ids?:[id]}
Envelope = {resource?,id,name,message,team_id,documents:[{id,position,name,status,artifacts:{artifactName:url},signers:[{id,full_name,email,whatsapp_phone_number,completed,signed_at}]}],counts:{status:count}|null,signing_urls:[{signer_id,url:string|null,embedded:boolean}],created_at}
```

São 1–20 documentos e 1–20 signatários únicos, todos associados a algum documento; não há etapas. Certificado exige um signatário sozinho por documento virtual. Campos collect pertencem exatamente aos signatários do documento, em coordenadas de página a 150 DPI. `field_name` e `field_required` substituem o nome e a obrigatoriedade do campo somente naquele documento. Envelopes exigem a funcionalidade no plano. Consulte estimativa e `max_total_credits`; custos variam por workspace. Consulte **Get Notification History** no documento de origem do convite. As duas consultas de signatários retornam `[]` antes do envio. Uma abertura pode vir de um scanner de links. Aguarde `document_ready` para baixar o arquivo certificado.

Operações adicionais usam **Custom API Call**, sempre com `followRedirects=false`. `E` é `/accounts/{accountId}/envelopes`; `O` é `/accounts/{accountId}/embed-origins`; as respostas preservam `{status,headers,body:{status,message,data}}`.

| Operação | Método/caminho e corpo completo | `data` |
|---|---|---|
| Estimar solicitação | `POST /documents/{documentId}/assignments/estimate-cost`, `{method:"virtual",signers:[{verification_method,notification_methods}]}` | `CostEstimate` |
| Estimar modelo | `POST /accounts/{accountId}/templates/{templateId}/documents/estimate-cost`, `{signers:[{role_id,verification_method?,notification_methods?,sign_as?}]}` | `CostEstimate` |
| Estimar lembrete | `POST /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/estimate-resend-cost` / `POST E/{id}/signers/{signerId}/estimate-resend-cost` | `{total,breakdown:[{code,name,cost}],credit_balance,has_sufficient_credits}` |
| Mover para equipe | `PUT /documents/{documentId}/team` / `PUT E/{id}/team`, `{team_id:string\|null}` | `Document` / `Envelope` |
| Estimar envelope | `POST E/estimate-cost`, `EnvelopeInput` | `CostEstimate`; não envia nem cobra |
| Renomear/reordenar | `PATCH E/{id}`, `{name?,message?:string\|null,document_ids?:[todos-os-ids-atuais]}` | `Envelope` |
| Adicionar documento | `POST E/{id}/documents`, `EnvelopeDocumentInput` e `max_total_credits?` | `Envelope`; somente signatários existentes |
| Remover documento | `DELETE E/{id}/documents/{documentId}`, sem corpo | `Envelope`; o documento removido é cancelado |
| Lembrar signatário | `PUT E/{id}/signers/{signerId}/resend`, sem corpo | `{is_sent,envelope_id,signer_id}` |
| Atividades | `GET E/{id}/activities?page=1&per-page=50`, sem corpo | `[DocumentActivity + {document_id,document_name}]` |
| Excluir envelope | `DELETE E/{id}`, sem corpo, após todos os documentos fecharem | `[]`; documentos permanecem |
| Origens permitidas | `GET O`; `POST O` ou `PUT O/{originId}` com `{origin:"https://app.example.com"}`; `DELETE O/{originId}` | lista/objeto `{id,origin,created_at}`; exclusão `[]` |

`CostEstimate = {documents,credits,needs_extra_document,extra_document_cost,total_credits,breakdown:[{code,name,cost,quantity,unit_cost}],document_balance,credit_balance,has_sufficient_resources,blocking_reason,message}`. `DocumentActivity = {id,event,message,payload:object|array|null,origin:{ip,location?,"user-agent"}|null,created_at}`.

### Agendamento com Custom API Call

Use `S = /accounts/{accountId}/scheduled-sends` e o escopo OAuth `documents:write`. Agende entre uma hora e 90 dias à frente. Cada prazo de assinatura deve ficar pelo menos duas horas depois de `send_at`. O plano precisa permitir agendamentos. Só envios pendentes podem ser cancelados ou antecipados. Consulte `next_attempt_at` se o limite diário de e-mails atrasar o envio. Não repita a criação sem consultar a lista, pois o agendamento não usa `Idempotency-Key`.

```text
POST /documents/{documentId}/scheduled-sends = corpo HTTP de Request Signatures + {send_at:ISO-8601|Unix} → ScheduledSend
POST S = EnvelopeInput + {send_at:ISO-8601|Unix} → ScheduledSend
GET S?document_id=doc_1&page=1&per-page=50 → [ScheduledSend]
PUT S/{id}/cancel ou PUT S/{id}/send (sem corpo) → ScheduledSend
ScheduledSend = {resource,id,type:assignment|envelope,document_ids,status:pending|processing|sent|cancelled|failed,send_at,next_attempt_at,assignment_id,envelope_id,failure_reason,created_at,processed_at}
```

## Gatilhos e payloads de webhook

**Document Signed** consulta documentos certificados, lê `/documents/{id}/activities`, emite cada conclusão uma vez e retorna o documento achatado mais a chave de deduplicação. Usa lookback de dez minutos, retoma backlogs paginados e não trata falhas de autorização como conclusão.

**New Event (Instant)** registra `/accounts/{accountId}/webhooks/endpoints` (uma vaga, até três em planos pagos) ou usa subscriptions legadas quando a listagem retorna 404. Guarda token aleatório na URL e segredo Standard Webhooks `whsec_…`, valida `webhook-id`, `webhook-timestamp`, HMAC-SHA256 do corpo bruto e tolerância de cinco minutos, deduplica por webhook/body ID e remove apenas seu endpoint. **Replace Existing Webhook** reutiliza o endpoint mais antigo quando não há vaga.

Eventos: `document_ready`, `document_expiring`, `document_expired`, `document_contract_updated`, `document_contract_renewal_notice`, `document_contract_expiring`, `document_contract_expired`, `document_contract_renewed`, `document_contract_terminated`, `document_contract_amended`, `document_contract_amendment_updated`, `document_approved`, `approval_rejected`, `signer_handoff`, `signer_replaced`, `signer_signed_document`, `signer_rejected_document`, `user_rejected_document`, `signer_viewed_document`, `signature_requested`, `signature_reminder_sent`, `signature_request_delivered`, `signature_request_opened`, `signature_request_delivery_failed`, `assignment_created`, `document_uploaded`, `document_metadata_ready`, `document_prepared`, `document_processing_failed`, `signer_created`, `signer_email_verified`, `signer_whatsapp_verified`, `signer_data_confirmed`, `signer_identity_verified`, `signer_identity_verification_failed`, `signer_identity_review_required`, `signer_identity_review_approved`, `signer_identity_review_rejected`, `template_created`, `template_processed`, `template_processing_failed`.

```text
Corpo = {id,event,message,payload,origin,created_at,subject,object,account_id}; datas do corpo são segundos Unix.
New Event = {events:[event],notification_email?,replace_existing?}
POST /accounts/{accountId}/webhooks/endpoints, PUT /accounts/{accountId}/webhooks/endpoints/{endpointId} = {name:"Activepieces",url,email,events,is_active:true,signing_enabled:true}
WebhookEndpoint = {resource,id,name,url,email,events,is_active,signing_enabled,is_held,held_since,created_at,updated_at,secret?}
Document Signed = {} → DocumentOutput
Saída de New Event = {event_id,event,message,occurred_at,account_id,actor_type,actor_id,actor_name,actor_email,object_type,object_id,object_name,detail_<cada chave do payload>,document_<cada campo achatado>}; detalhes aninhados viram strings JSON.
```

## Payloads do protocolo OAuth

Discovery: issuer `https://auth.assinafy.com.br`; endpoint de autorização `/oauth/authorize`; endpoint de token `https://api.assinafy.com.br/v1/oauth/token`. O Activepieces valida `state`, usa o callback HTTPS cadastrado e envia:

```text
Query de autorização = {response_type:"code",client_id,redirect_uri,scope,state,code_challenge,code_challenge_method:"S256",resource:"https://api.assinafy.com.br"}
Corpo do token por código = {grant_type:"authorization_code",code,redirect_uri,code_verifier,client_id,client_secret,resource:"https://api.assinafy.com.br"}
Corpo do refresh = {grant_type:"refresh_token",refresh_token,client_id,client_secret,resource:"https://api.assinafy.com.br"}
Resposta de token = {access_token,token_type:"Bearer",expires_in:3600,refresh_token,scope}; refresh tokens giram, portanto substitua o token armazenado de forma atômica.
Erro OAuth = {error,error_description}; falhas de autorização da API usam o envelope normal e podem incluir WWW-Authenticate insufficient_scope.
```

## Regras de contratos e status

Datas contratuais são `YYYY-MM-DD` reais desde o ano 1000; fim ≥ início. Valor 0–9.999.999.999.999,99 com ≤2 decimais; meses 1–600; aviso/período 0–3650 dias; metadata tem ≤50 chaves `[A-Za-z0-9_.-]{1,40}` e texto ≤500; referências externas têm ≤20 pares `{system,id}`. Status: `draft|active|expired|terminated`; relação: `amendment|renewal|termination`. `updated_at` desatualizado retorna 409. Preserve `term`/data originais numa repetição para não renovar duas vezes após perda de resposta.

Status de documento: `uploading`, `uploaded`, `metadata_processing`, `metadata_ready`, `pending_signature`, `pending_identity_review`, `certificating`, `certificated`, `rejected_by_signer`, `rejected_by_user`, `expired`, `failed`. Apenas `metadata_ready`, `pending_signature`, `pending_identity_review`, recusados/cancelados, expirados e falhos podem ser excluídos.

## Desenvolvimento e publicação

```sh
npm install
npm run lint && npm run typecheck && npm run test:coverage
npm run licenses && npm run build
npm publish ./dist --dry-run
```

Testes unitários bloqueiam rede real. Suítes opt-in: `ASSINAFY_LIVE=1 ASSINAFY_API_KEY=… npm run test:live`, `npm run test:production` e `npm run test:oauth` somente leitura; veja `test/live.test.ts` para flags e limpeza. Node.js 26 LTS é usado no desenvolvimento/publicação; Node.js 24 continua suportado e é o alvo do bundle. A publicação usa tag anotada `piece-assinafy-vX.Y.Z` após validações de versão, changelog e licenças.

## Licença

MIT; avisos de terceiros empacotados estão em [LICENSE](LICENSE).
