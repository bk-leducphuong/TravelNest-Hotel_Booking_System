# Trestay proposed bilingual graduation report outline

This outline preserves the supplied six-chapter application-project pattern. Both editions use the same semantic section IDs and technical scope; the titles below are paired Vietnamese/English titles, not instructions to translate sentence by sentence. Evidence IDs refer to the [inventory](trestay-evidence-inventory.md).

Provisional Vietnamese title: **Thiết kế và xây dựng hệ thống đặt phòng khách sạn Trestay**. Provisional English title: **Design and Implementation of Trestay, a Hotel Booking System**. Confirm the official registered title before using either on a submission cover.

## Preliminary sections

Cover and inner cover; acknowledgements; Vietnamese abstract; English abstract; contents; list of figures; list of tables; abbreviations; terminology. Add declaration, assigned-task sheet, or approval pages only when required by the applicable official template. Keep project/student metadata in one shared source. Each edition should contain both abstract languages if the approved format retains the supplied template's pattern.

## Chapter 1 Giới thiệu đề tài / Introduction

### 1.1 Đặt vấn đề / Problem statement

1.1.1 Bối cảnh đặt phòng và điều phối nhiều bên / Booking context and coordination among participants.

1.1.2 Các rủi ro về tồn phòng và giao dịch tài chính / Inventory and financial transaction risks.

Explain the concrete software problem before naming a solution. Use verified sources for market or industry statements; avoid unsupported tourism or adoption statistics.

### 1.2 Mục tiêu và phạm vi / Objectives and scope

1.2.1 Các nhóm người dùng và phạm vi nghiệp vụ / User groups and business scope.

1.2.2 Mục tiêu kỹ thuật và câu hỏi đánh giá / Engineering objectives and evaluation questions.

State the guest, property staff/owner, and platform staff scopes. Distinguish implemented objectives from future work and separately identify laboratory evaluation.

### 1.3 Định hướng giải pháp và đóng góp / Solution direction and contributions

1.3.1 Định hướng kiến trúc và công nghệ / Architecture and technology direction.

1.3.2 Các đóng góp chính của đồ án / Main project contributions.

Summarize concurrency safeguards, recoverable finance, settlement/accounting, and scaling analysis without repeating their mechanisms. Evidence: A01–A08, D01–D12, E01–E06.

### 1.4 Bố cục đồ án / Report organization

Use connected prose describing what subsequent chapters contribute to the argument. Write this after the final structure stabilizes.

## Chapter 2 Khảo sát và phân tích yêu cầu / Context and Requirements Analysis

### 2.1 Khảo sát hiện trạng / Context and existing systems

2.1.1 Quy trình của khách và cơ sở lưu trú / Guest and property workflows.

2.1.2 So sánh có giới hạn với các hệ thống liên quan / Focused comparison with related systems.

2.1.3 Phạm vi và cơ sở hình thành yêu cầu / Scope and basis for requirements.

Build a modest comparison using dated primary product sources. Requirements reconstructed from code must be identified as such. Do not invent interviews, questionnaires, survey respondents, or market validation.

### 2.2 Tổng quan chức năng / Functional overview

2.2.1 Tác nhân và biểu đồ ca sử dụng tổng quát / Actors and overall use-case diagram.

2.2.2 Nhóm chức năng của khách / Guest functions.

2.2.3 Nhóm chức năng quản trị cơ sở lưu trú / Property administration functions.

2.2.4 Nhóm chức năng quản trị nền tảng / Platform administration functions.

Show external identity/payment providers as supporting actors where appropriate. Relate roles to server permissions rather than relying on frontend menu visibility. Evidence: A02, A06–A07, X01–X02.

### 2.3 Đặc tả các ca sử dụng cốt lõi / Core use-case specifications

2.3.1 Tìm kiếm và lựa chọn phòng / Search and offer selection.

2.3.2 Giữ phòng và tạo đặt phòng / Holding rooms and creating a booking.

2.3.3 Thanh toán và xác nhận đặt phòng / Payment and booking confirmation.

2.3.4 Hủy đặt phòng và theo dõi hoàn tiền / Cancellation and refund tracking.

2.3.5 Quản lý tồn phòng và nghiệp vụ lưu trú / Inventory and stay operations.

2.3.6 Lập và xử lý khoản chi trả cho chủ cơ sở / Generating and processing owner payouts.

For each selected use case specify actors, preconditions, trigger, main flow, alternative/failure flows, postconditions, and authorization scope. Supporting reviews, messages, promotions, media, and onboarding can be summarized and moved to an appendix if necessary. Evidence: D01–D12, S01–S04.

### 2.4 Yêu cầu phi chức năng và tiêu chí đánh giá / Quality requirements and evaluation criteria

2.4.1 Tính nhất quán và an toàn tài chính / Consistency and financial safeguards.

2.4.2 Hiệu năng và khả năng mở rộng / Performance and scalability.

2.4.3 Bảo mật và cô lập dữ liệu theo khách sạn / Security and hotel-scoped isolation.

2.4.4 Khả năng phục hồi và quan sát / Recoverability and observability.

2.4.5 Khả năng sử dụng và duy trì / Usability and maintainability.

Create a requirement-to-mechanism-to-test table. Separate a desired target, a configured harness threshold, and an observed result. Do not label a lab latency threshold as a production SLA.

## Chapter 3 Nền tảng lý thuyết và công nghệ / Technical Foundations and Technology Choices

### 3.1 Kiến trúc và ranh giới mô-đun / Architecture and module boundaries

3.1.1 Đơn khối mô-đun và miền nghiệp vụ / Modular monolith and business domains.

3.1.2 So sánh với việc tách dịch vụ / Comparison with service extraction.

Explain concepts needed for the actual design. Retrospective alternative analysis is separate from documented decision history. Evidence: A03–A05, A08.

### 3.2 Giao dịch và kiểm soát đồng thời / Transactions and concurrency control

3.2.1 Giao dịch quan hệ và cập nhật có điều kiện / Relational transactions and guarded updates.

3.2.2 Tính lũy đẳng, khóa và bất biến nghiệp vụ / Idempotency, locks, and business invariants.

Define the vocabulary used in Chapter 5 and cite verified database/distributed-systems references. Do not claim formal serializability without analyzing the actual isolation/locking behavior.

### 3.3 Xử lý bất đồng bộ và phục hồi / Asynchronous processing and recovery

3.3.1 Hàng đợi, hộp thư sự kiện và tái xử lý / Queues, event inbox/outbox, and redelivery.

3.3.2 Trạng thái chưa xác định và đối soát / Unknown outcomes and reconciliation.

Distinguish durable business records from in-process events and realtime hints. Evidence: A04, D06–D12.

### 3.4 Các lựa chọn công nghệ / Technology choices

3.4.1 Vue, Nuxt và các kênh giao diện / Vue, Nuxt, and presentation channels.

3.4.2 Express, MySQL, Redis và BullMQ / Express, MySQL, Redis, and BullMQ.

3.4.3 Keycloak, Stripe và lưu trữ tương thích S3 / Keycloak, Stripe, and S3-compatible storage.

3.4.4 k3s, Argo CD và hệ thống giám sát / k3s, Argo CD, and monitoring.

Keep this chapter concise and explain fit and trade-offs. Avoid generic tutorials or descriptions of retired services as active components.

## Chapter 4 Phân tích thiết kế triển khai và đánh giá hệ thống / System Design Implementation and Evaluation

### 4.1 Thiết kế kiến trúc / Architecture design

4.1.1 Ngữ cảnh và các thành phần triển khai / Context and deployable components.

4.1.2 Ranh giới miền và giao diện công khai / Domain boundaries and public interfaces.

4.1.3 Luồng yêu cầu và luồng công việc nền / Request and background-work flows.

Provide current context/container and module-dependency figures. Show one codebase with API and worker processes, not a microservice per folder. Evidence: A01–A05, A08.

### 4.2 Thiết kế dữ liệu / Data design

4.2.1 Các cụm thực thể và quyền sở hữu bảng / Entity groups and table ownership.

4.2.2 Mô hình tồn phòng và đặt phòng / Inventory and booking model.

4.2.3 Thanh toán hoàn tiền chi trả và sổ cái / Payments, refunds, payouts, and ledger.

4.2.4 Ràng buộc chỉ mục và tiến hóa lược đồ / Constraints, indexes, and schema evolution.

Use grouped readable ERDs plus a compact table of critical uniqueness/foreign-key constraints. Migrations after baseline are essential. Evidence: D01–D11.

### 4.3 Thiết kế và xây dựng các luồng chính / Main workflow implementation

4.3.1 Xác thực và phân quyền theo khách sạn / Authentication and hotel-scoped authorization.

4.3.2 Tìm kiếm khả dụng và lựa chọn ưu đãi / Search eligibility and offer selection.

4.3.3 Giữ phòng đặt phòng và vòng đời lưu trú / Hold, booking, and stay lifecycle.

4.3.4 Thanh toán hủy phòng và chi trả / Payment, cancellation, and owner settlement.

4.3.5 Thông báo hội thoại phương tiện và phân tích / Notifications, messaging, media, and analytics.

Explain the ordinary paths and cross-reference Chapter 5 for difficult mechanisms. Include current representative UI screens with captions explaining their purpose rather than a screenshot catalogue. Evidence: D01–D12, S01–S04, X01–X04.

### 4.4 Triển khai và vận hành / Deployment and operations

4.4.1 Cấu hình k3s và phụ thuộc có trạng thái / k3s configuration and stateful dependencies.

4.4.2 Tích hợp liên tục và triển khai GitOps / Continuous integration and GitOps deployment.

4.4.3 Nhật ký chỉ số cảnh báo và kiểm tra sức khỏe / Logs, metrics, alerts, and health checks.

Separate desired topology from dated operational observations. Explain the single-node failure domain; do not infer high availability from replica count. Evidence: O01–O04, T03.

### 4.5 Kiểm thử và đánh giá chức năng / Testing and functional evaluation

4.5.1 Chiến lược kiểm thử và môi trường / Test strategy and environments.

4.5.2 Kết quả chức năng phân quyền và nghiệp vụ / Functional, authorization, and business results.

4.5.3 Phạm vi bao phủ và giới hạn bằng chứng / Coverage and evidence limitations.

Provide current results only after executing the chosen suites. Explain advisory CI gates candidly. Chapter 5 owns detailed contention/financial/scaling experiments to avoid duplicate tables. Evidence: T01–T03 and the approved experiment register.

## Chapter 5 Các giải pháp và đóng góp nổi bật / Engineering Solutions and Contributions

Each contribution follows problem, solution, and results. Begin with the concrete failure risk, show the mechanism and its alternatives, and then assess what the available evidence permits concluding.

### 5.1 Bảo toàn tồn phòng khi có truy cập đồng thời / Preserving inventory under concurrent checkout

5.1.1 Hiện tượng vượt tồn từ kiểm tra rồi cập nhật / Overselling from read-then-write checks.

5.1.2 Cập nhật có điều kiện và giao dịch nhiều ngày / Guarded updates and multi-night transactions.

5.1.3 Thử nghiệm tranh chấp và giới hạn bảo đảm / Contention experiments and guarantee limits.

Figures: failing interleaving versus guarded update; hold/booking state diagram. Table: last-room, limited-stock, release/expiry and duplicate cases with artifact-backed invariants. Evidence: D01–D04, E01.

### 5.2 Phục hồi giao dịch tài chính an toàn khi thử lại / Recoverable financial workflows under retries

5.2.1 Webhook trùng lặp và kết quả nhà cung cấp chưa xác định / Duplicate webhooks and unknown provider outcomes.

5.2.2 Nghĩa vụ bền vững khóa thuê và đối soát / Durable obligations, leases, and reconciliation.

5.2.3 Kiểm chứng hoàn tiền và các tình huống lỗi / Refund verification and fault cases.

Figures: local/provider state distinction and lost-response sequence. Table: separate base run and focused fault cases, preserving simulator and missing-environment limitations. Evidence: D05–D08, D12, E04.

### 5.3 Bảo toàn nghĩa vụ chi trả và tính nhất quán sổ cái / Preserving payout liabilities and ledger consistency

5.3.1 Xung đột giữa hoàn tiền và chi trả / Refund and payout competition for funds.

5.3.2 Khóa số dư phân bổ đặt phòng và ghi sổ cân bằng / Balance locking, booking allocation, and balanced posting.

5.3.3 Kiểm chứng chi trả và phạm vi chưa đánh giá / Payout verification and unevaluated scope.

Figures: eligibility/allocation/transfer/reconciliation sequence and reservation states. Tables: ledger example derived from a verified fixture and component verification outcomes. Explicitly distinguish transfer from bank payout. Evidence: D08–D11, E05.

### 5.4 Đánh giá giới hạn mở rộng trên tài nguyên hữu hạn / Evaluating scaling limits under constrained resources

5.4.1 Câu hỏi thực nghiệm biến kiểm soát và chính sách chấp nhận / Experimental questions, controls, and acceptance policy.

5.4.2 So sánh CPU số bản sao và nhóm kết nối / Comparing CPU, replica count, and connection pools.

5.4.3 Phân tích trạng thái hỗn hợp và hiện tượng suy giảm / Mixed outcomes and degradation analysis.

5.4.4 Khả năng phục hồi thử nghiệm ngắn và đe dọa tính hợp lệ / Recovery, short stability checks, and threats to validity.

Figures: offered/achieved throughput with drops; endpoint p95 and ranges; synchronized pool/event-loop/DB traces; explicit restart/fault windows where available. Avoid averaging away failed runs or combining different experimental versions. Evidence: E02–E03, E06–E07, O03. Recover raw VM artifacts before final plots.

## Chapter 6 Kết luận và hướng phát triển / Conclusions and Future Work

### 6.1 Kết quả đạt được / Achieved outcomes

6.1.1 Mức độ đáp ứng mục tiêu / Achievement against objectives.

6.1.2 Đóng góp kỹ thuật và bài học / Engineering contributions and lessons.

Map conclusions back to the objectives and RQs. Distinguish implemented behavior, historically verified outcomes, and results still unverified for the current revision.

### 6.2 Hạn chế / Limitations

6.2.1 Giới hạn chức năng vận hành và bảo mật / Functional, operational, and security limits.

6.2.2 Giới hạn thực nghiệm và khả năng khái quát / Experimental limits and generalizability.

Cover the single-node deployment, provider/simulator distinction, tested currency scope, missing long-duration evaluation, current CI evidence, historical-image differences, and unevaluated ranking quality where applicable.

### 6.3 Hướng phát triển / Future work

6.3.1 Củng cố kiểm chứng và vận hành / Strengthening verification and operation.

6.3.2 Mở rộng có điều kiện theo nhu cầu / Demand-driven extensions.

Prioritize reliable tests, environment capture, restore/recovery evidence, and broader financial cases before speculative service extraction or personalization. Every future feature is explicitly prospective.

## References and appendices

Use one verified bibliography and the same semantic citation keys in both editions. Cite actual technical sources and primary documentation; samples' bibliographies are leads to verify, not references to copy unquestioned.

Proposed appendices: detailed use cases and permission matrix; supplemental ERDs/data dictionary; state/sequence diagrams; experiment protocol and sanitized artifact manifest; full test results and exclusions; selected API contracts and reproduction commands. Long source listings and all UI screenshots are unnecessary unless they substantiate a specific argument.

## Required figure and table inventory

| Asset ID | Asset and purpose | Evidence |
| --- | --- | --- |
| FIG-CONTEXT | Three user channels, API/worker, identity, stores, and payment provider | A01–A07, O01–O02 |
| FIG-MODULES | Current module boundaries and permitted interfaces | A03–A05, A08 |
| FIG-ERD-* | Grouped ERDs with actual cardinalities/critical constraints | D11 and domain models |
| FIG-BOOKING | Hold creation, expiry, conversion, payment, and cancellation states | D01–D06 |
| FIG-CONTENTION | Race interleaving and atomic guard | D02, E01 |
| FIG-REFUND | Commit, claim, provider request, lost response, retry/reconciliation | D05–D08 |
| FIG-PAYOUT | Eligibility, reservations, allocation, transfer, settlement | D08–D10 |
| FIG-OPS | GitOps topology and metric/log path with status/date | O01–O04 |
| FIG-SCALE-* | Curated throughput/latency/resource and recovery plots | E02–E03, E06 after artifact validation |
| TAB-REQ | Requirement, implementation, verification, and result mapping | D/S/X/T sources |
| TAB-DECISION | Alternatives, documented rationale or retrospective analysis, trade-offs | A/D/S/O sources |
| TAB-EXPERIMENT | Revision, workload, environment, repeat, verdict, and exclusion summary | E01–E07 |
| TAB-RESULT-* | Invariant, financial, scaling, and limitation results | Verified curated data only |

Use shared figure IDs/topology and localized labels from common editable sources. Reuse current diagram sources only after semantic review. Every figure/table must be discussed in both editions and linked to the same evidence record.
