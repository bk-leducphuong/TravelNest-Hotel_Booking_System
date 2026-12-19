# Rà soát văn phong học thuật tiếng Việt — Báo cáo đồ án Trestay

**Đối tượng:** bản PDF 108 trang, tiêu đề “Thiết kế và xây dựng hệ thống đặt phòng khách sạn Trestay”, ngày trên bìa 12/2026.

**Mục đích:** giúp tác giả sửa văn phong, thuật ngữ và khả năng đọc hiểu, đồng thời bảo toàn nội dung kỹ thuật. Đây là bản góp ý để chỉnh sửa nguồn LaTeX, không phải bản PDF đã sửa hoặc xác nhận đầy đủ tính đúng đắn kỹ thuật của hệ thống.

## 1. Nhận xét tổng quan

Báo cáo có cấu trúc tốt và luận điểm kỹ thuật đáng giữ: quản lý số lượng phòng theo ngày, kiểm soát đồng thời, xử lý lũy đẳng, phục hồi giao dịch tài chính, đối soát và đánh giá tải. Chương 5 có điểm mạnh là phân biệt lập luận về điều kiện cập nhật với kết quả kiểm thử, và không nâng kết quả mô phỏng hoặc số liệu lịch sử thành khẳng định về môi trường sản xuất. Chương 6 cũng ghi nhận giới hạn về luồng quản trị số phòng, khả năng tái lập và thiếu dữ liệu nguồn. Không nên làm mất các giới hạn này khi biên tập.

Vấn đề lớn không phải chính tả, mà là **hiện tượng dịch sát cấu trúc và thuật ngữ tiếng Anh**: các câu danh từ hóa nhiều lớp, thiếu chủ thể hoặc đối tượng, và sử dụng xen kẽ tiếng Anh/Việt thiếu quy tắc. Một số thuật ngữ không chỉ thiếu tự nhiên mà còn có thể khiến người đọc hiểu sai cơ chế. Ví dụ, “tồn phòng” có thể là tổng số phòng phân bổ, số đã đặt, số đang giữ hoặc số vẫn có thể bán; không được thay thế hàng loạt bằng một cụm duy nhất.

### Nhóm lỗi chính

| Nhóm | Biểu hiện | Nguyên tắc chỉnh |
|---|---|---|
| Dịch từ máy móc | khóa thuê, hiệu ứng, hình chiếu, đường ghi, bản chụp | Mô tả cơ chế bằng tiếng Việt; giữ thuật ngữ Anh ở lần đầu nếu cần. |
| Thiếu đối tượng | tăng tồn giữ, độ phủ ngày, nghĩa vụ mở, tốc độ đạt | Nêu đối tượng và đại lượng cụ thể. |
| Trộn Anh–Việt | booking, hold, offer, provider, worker, retry, commit, pool, ảnh | Dùng cách gọi tiếng Việt thống nhất trong văn bản; giữ nguyên mã, tên bảng, API, trạng thái. |
| Câu nặng cấu trúc danh từ | “phần khả dụng cần xét…”, “ý định kiểm chứng” | Chủ thể → hành động → đối tượng → tác dụng hoặc giới hạn. |
| Khẳng định thiếu điều kiện | đúng một lần, bảo toàn tồn, năng lực VM, đã xác minh | Luôn nêu phạm vi, điều kiện thực thi, nguồn dữ liệu và giới hạn. |
| Cách diễn đạt số liệu | lượt bỏ, tốc độ đề nghị, baseline, cửa sổ sạch | Định nghĩa rõ metric và đơn vị, dùng cùng tên trên bảng/hình. |
| Lỗi trình bày nhỏ | “như sau::”, “riêng. [6], [7].”, cột bị ngắt | Rà soát nguồn LaTeX và biên dịch lại. |

### Ưu tiên thực hiện

1. **Cao nhất:** thay email minh họa; sửa tóm tắt; thống nhất thuật ngữ kiến trúc, số lượng phòng, hoàn tiền và chi trả; giữ nguyên giới hạn kỹ thuật quan trọng.
2. **Cao:** sửa Chương 1–3 để người đọc hiểu bài toán và yêu cầu mà không cần đọc mã nguồn.
3. **Cao:** sửa Chương 4–5, đặc biệt các bảng, hình, luận điểm về concurrency, kết quả chưa xác định tại nhà cung cấp, đối soát và tải. Đây là phần chứa nhiều thuật ngữ dịch sát nhất.
4. **Trung bình:** sửa Chương 6, phụ lục, tên cột dữ liệu, danh mục thuật ngữ và tài liệu tham khảo; kiểm tra sự đồng bộ hai bản ngôn ngữ.
5. **Cuối cùng:** xây dựng PDF mới, kiểm tra lại số trang, chú thích, tham chiếu, bảng/ảnh không tràn lề và đối chiếu các thông số.

## 2. Quy ước biên tập đề xuất cho toàn bộ báo cáo

- Viết trang trọng, khách quan nhưng tự nhiên. Ưu tiên động từ cụ thể, ví dụ “hệ thống kiểm tra…”, “dịch vụ ghi nhận…”, “kết quả cho thấy…”.
- Dùng “đồ án” khi nói mục tiêu, đóng góp, phương pháp; dùng “hệ thống Trestay” khi nói hành vi phần mềm; dùng “báo cáo” khi nói nội dung, nguồn bằng chứng hoặc cách trình bày.
- Với một câu có nhiều cơ chế, tách nếu các cơ chế giải quyết các rủi ro khác nhau. Không yêu cầu phải dùng câu dài mới là học thuật.
- Thuật ngữ lần đầu xuất hiện: tiếng Việt và tiếng Anh trong ngoặc khi giúp truy vết kỹ thuật. Sau đó dùng nhất quán tiếng Việt. Giữ tiếng Anh đối với tên riêng, định danh mã, API, trường dữ liệu, tên module khi nói trực tiếp về mã, mã trạng thái, công cụ và định dạng.
- Một lần “giữ phòng” là hành vi; “bản ghi giữ phòng” là đối tượng Hold; “số phòng đang giữ” là đại lượng. Không dùng cùng một từ để chỉ cả ba.
- “Đơn đặt phòng” chỉ đối tượng booking, “đặt phòng” chỉ hành động/quy trình. Phân biệt khách với ứng dụng phía khách (client).
- “Checkout” lúc mua là trang/bước xác nhận đặt phòng; “check-out” trong ngày lưu trú là trả phòng.
- Không tự thay “offer” thành “ưu đãi”: lựa chọn phòng có giá và điều kiện là offer; khuyến mại mới là promotion, discount là giảm giá.
- Dùng “bảo đảm”, “mô-đun”, “kiểm thử”, “thực nghiệm”, “lũy đẳng” nhất quán, không cần cố dịch tên framework.
- Dùng “mức tải mục tiêu”, “thông lượng thực tế”, “số lượt lặp bị bỏ qua”; chỉ gọi đơn vị yêu cầu/giây hoặc lượt lặp/giây theo đúng metric đo. Không biến số tải mục tiêu thành kết quả đã đạt.
- Không dùng “đã kiểm chứng” khi chỉ có mô tả mã; không thay “có nguy cơ” bằng “chắc chắn”; không xóa ca thất bại, giới hạn dữ liệu hoặc điều kiện mô phỏng.
- Giữ nguyên tất cả số liệu, công thức, mã trạng thái, khóa định danh, nhãn LaTeX, trích dẫn và đường dẫn nguồn. Kiểm tra khi sửa nhãn bảng/hình và cả bản tiếng Anh.

## 3. Bảng thuật ngữ Anh–Việt ưu tiên áp dụng

| Thuật ngữ | Cách dùng trong văn bản | Lưu ý |
|---|---|---|
| Modular monolith | kiến trúc nguyên khối mô-đun | Tên Anh ở lần đầu. |
| Business domain | miền nghiệp vụ | “Quy tắc nghiệp vụ” cho business rules. |
| Backend / frontend | hệ thống phía máy chủ / ứng dụng phía người dùng (hoặc giao diện) | Backend có thể giữ khi nói tên thành phần; không dùng xen kẽ tùy tiện. |
| Room inventory | dữ liệu số lượng phòng theo ngày / quản lý số lượng phòng | Gồm total, booked, held, available; phân biệt cụ thể. |
| Total rooms | tổng số phòng được phân bổ | Không phải số phòng khả dụng. |
| Held rooms | số phòng đang giữ | Khác hold record. |
| Booked rooms | số phòng đã đặt | Khác số đơn. |
| Availability | số lượng phòng khả dụng; điều kiện còn phòng | Nêu đúng đại lượng. |
| Hold | giữ phòng tạm thời; bản ghi giữ phòng | Giữ Hold/holds trong mô tả model. |
| Booking | đơn đặt phòng | Duy trì booking_id, bookings. |
| Checkout | bước xác nhận đặt phòng | Khác check-out. |
| Offer | lựa chọn phòng kèm giá và điều kiện | Không đồng nhất với promotion. |
| Promotion / discount | khuyến mại / mức giảm giá | Mã khuyến mại nếu coupon. |
| Snapshot | dữ liệu được lưu tại thời điểm xác định | Điều khoản lúc đặt; dữ liệu tổng hợp tìm kiếm là ngữ cảnh khác. |
| Pricing fingerprint | mã nhận diện báo giá | Chỉ gọi giá trị băm khi có bằng chứng. |
| Conditional update | cập nhật có điều kiện | SQL UPDATE. |
| Atomicity | tính nguyên tử | Cả giao dịch thành công hoặc hoàn tác. |
| Invariant | ràng buộc bất biến | Định nghĩa cụ thể, không khẳng định toàn hệ thống nếu còn luồng ghi khác. |
| Transaction | giao dịch cơ sở dữ liệu / giao dịch tài chính | Phân biệt theo ngữ cảnh; giữ Transaction khi tên model. |
| Commit / rollback | ghi nhận thành công giao dịch / hoàn tác giao dịch | Có thể giữ COMMIT/ROLLBACK ở sơ đồ. Git commit khác nghĩa. |
| Contention / race | tranh chấp tài nguyên / tình huống cạnh tranh giữa yêu cầu đồng thời | Không dùng “tranh chấp” vô chủ thể. |
| Deadlock | khóa chết | Lần đầu có thể ghi deadlock. |
| Idempotency | tính lũy đẳng | Thực hiện lại cùng thao tác không tạo thêm tác động ngoài ý định. |
| Idempotency key | khóa lũy đẳng | Mã chống xử lý trùng lặp, có phạm vi/thời hạn. |
| Retry / replay | thử lại / trả lại kết quả đã lưu hoặc gửi lại yêu cầu | Replay phụ thuộc đối tượng được phát lại. |
| Lease | quyền xử lý có thời hạn; cơ chế khóa có thời hạn | Không dùng “khóa thuê”. |
| Fencing token | mã bảo vệ quyền xử lý | Giải thích giúp ngăn tiến trình cũ ghi sau khi mất quyền; giữ tên Anh. |
| Durable obligation | nghĩa vụ được lưu bền vững trong CSDL | Có thể diễn đạt “lưu nghĩa vụ hoàn tiền để tiếp tục xử lý sau sự cố”. |
| Financial reconciliation | đối soát giao dịch / đối soát tài chính | Không chỉ xác minh một mã thành công. |
| Payment provider | nhà cung cấp dịch vụ thanh toán | Không gọi mọi provider là Stripe khi dùng mô phỏng. |
| Side effect / provider effect | tác động nghiệp vụ / giao dịch phát sinh tại nhà cung cấp | Theo ngữ cảnh: ghi DB, tạo refund, transfer… |
| Refund | hoàn tiền / khoản hoàn tiền / nghĩa vụ hoàn tiền | Nêu đối tượng và trạng thái. |
| Payout (nội bộ) | khoản chi trả cho chủ cơ sở lưu trú | Phân biệt payout ngân hàng. |
| Transfer | chuyển tiền đến tài khoản kết nối | Không đồng nghĩa tiền vào ngân hàng. |
| Bank payout | chi trả đến tài khoản ngân hàng | Có thể giữ cụm Anh ở lần đầu. |
| Ledger | sổ cái tài chính | Bút toán ghi Nợ/Có; cân bằng không chứng minh mọi nghĩa vụ đủ. |
| Ledger entry | bút toán / dòng bút toán | Nhóm bút toán theo sự kiện. |
| Worker / job | tiến trình xử lý nền / tác vụ | Job status giữ mã kỹ thuật. |
| Outbox | bảng sự kiện chờ xử lý (outbox) | Không tự khẳng định cơ chế cụ thể khác report. |
| Webhook receipt | bản ghi tiếp nhận và xử lý webhook | Phân biệt sự kiện bên ngoài. |
| Payload | nội dung thông điệp/yêu cầu | Có thể giữ payload khi mô tả field. |
| Media / object | tệp đa phương tiện / đối tượng lưu trữ | Không dùng “phương tiện”. |
| Container image | image triển khai / ảnh container | Khác hình ảnh giao diện. |
| Deployment manifest | tệp khai báo cấu hình triển khai (manifest) | Tên file giữ nguyên. |
| Replica | bản sao của ứng dụng/dịch vụ | Trong ngữ cảnh Kubernetes: số pod/bản sao. |
| Probe | kiểm tra trạng thái (probe) | Phân biệt startup/liveness/readiness. |
| Connection pool | nhóm kết nối cơ sở dữ liệu (connection pool) | Không dùng “pool tổng” nếu không định nghĩa. |
| Event loop | vòng lặp sự kiện | Có thể giữ Node.js event loop lần đầu. |
| Telemetry | dữ liệu quan sát hệ thống | Có thể bao gồm metrics/logs/traces; nêu loại được thu thật. |
| Baseline | kết quả đo cơ sở / mốc tham chiếu | Cẩn thận khi dùng cho SQL/schema, code size. |
| Offered load | mức tải mục tiêu / tốc độ gửi mục tiêu | Nêu đơn vị. |
| Achieved throughput | thông lượng thực tế | Đọc cùng mức mục tiêu. |
| Dropped iterations | lượt lặp bị bỏ qua | Không đồng nghĩa lỗi HTTP. |
| Spike / soak | kiểm thử tải tăng đột ngột / kiểm thử tải duy trì dài | 10 phút chỉ là thử ổn định ngắn. |
| Fixture | dữ liệu và điều kiện kiểm thử chuẩn bị trước | Không nói dữ liệu sản xuất. |
| Simulator | bộ mô phỏng | Giữ giới hạn khi nhận xét kết quả. |
| Assertion / test suite | phép kiểm tra điều kiện / bộ kiểm thử | Không đồng nhất số assertion với số ca kiểm thử. |
| Verdict | kết luận đánh giá theo tiêu chí | Giữ tên trường JSON trong tài liệu tái lập. |
| Migration | cập nhật lược đồ (migration) | Tên tệp/lệnh giữ nguyên. |
| Dirty state | trạng thái có thay đổi chưa commit | Không dùng “cây mã bẩn”. |
| Raw evidence | dữ liệu thực nghiệm gốc | Khác báo cáo tổng hợp. |
| Threats to validity | yếu tố ảnh hưởng đến tính hợp lệ | Không dùng “đe dọa” máy móc. |
| Reproducibility | khả năng tái lập | Không suy ra tái lập chỉ vì có script. |

## 4. Bản viết lại đề xuất — Tóm tắt nội dung

Phiên bản này viết lại toàn bộ tóm tắt tiếng Việt, giữ phạm vi và giới hạn của bản gốc. Cần biên dịch kiểm tra độ dài trang, và đồng bộ Abstract tiếng Anh nếu chọn dùng.

> Đặt phòng khách sạn trực tuyến đòi hỏi sự phối hợp giữa thông tin phòng, số lượng phòng khả dụng theo từng ngày và các giao dịch tài chính. Khi nhiều khách cùng yêu cầu đặt phòng trong khi chỉ còn một phòng, hoặc khi yêu cầu thanh toán được gửi lại, hệ thống cần duy trì tính nhất quán của dữ liệu và cung cấp phản hồi phù hợp cho người dùng. Đồ án giải quyết bài toán này thông qua thiết kế và xây dựng Trestay, gồm ứng dụng dành cho khách, ứng dụng quản trị cơ sở lưu trú và ứng dụng quản trị nền tảng.
>
> Hệ thống áp dụng kiến trúc nguyên khối mô-đun (modular monolith), cho phép tổ chức mã nguồn theo các miền nghiệp vụ và thực hiện những thay đổi dữ liệu liên quan trong cùng một giao dịch MySQL. Vue.js và Nuxt được sử dụng để xây dựng giao diện người dùng, Express cung cấp API, còn Redis và BullMQ hỗ trợ xử lý các tác vụ nền. Keycloak đảm nhiệm quản lý định danh và xác thực, Stripe hỗ trợ giao dịch thanh toán, và dịch vụ lưu trữ đối tượng tương thích S3 được sử dụng để lưu trữ hình ảnh.
>
> Để duy trì các ràng buộc về số lượng phòng theo ngày trong luồng đặt phòng, hệ thống sử dụng câu lệnh cập nhật SQL có điều kiện kết hợp với giao dịch cơ sở dữ liệu bao phủ toàn bộ kỳ lưu trú. Cơ chế định danh thao tác, lưu trữ nghĩa vụ hoàn tiền, quyền xử lý có thời hạn và đối soát giao dịch hỗ trợ việc tiếp tục xử lý khi mất phản hồi hoặc nhận webhook trùng lặp. Quy trình chi trả cho chủ cơ sở lưu trú liên kết các khoản tiền được phân bổ theo từng đơn đặt phòng với những nhóm bút toán cân bằng trong sổ cái, qua đó hỗ trợ truy vết nghĩa vụ tài chính từ giao dịch ban đầu đến kết quả xử lý.
>
> Kết quả của đồ án là hệ thống gồm ba ứng dụng, hệ thống phía máy chủ được tổ chức theo miền nghiệp vụ và quy trình triển khai theo phương pháp GitOps. Việc đánh giá kết hợp kiểm thử đơn vị, kiểm thử tích hợp với MySQL và Redis trong môi trường cô lập, cùng các kết quả thực nghiệm đã lưu về xử lý yêu cầu đồng thời, hoàn tiền và kiểm thử tải. Đóng góp chính của đồ án là kết hợp quy trình đặt phòng với các cơ chế kiểm soát giao dịch và phục hồi sau sự cố có thể kiểm chứng. Những giới hạn thực nghiệm được phân tích nhằm xác định các hướng hoàn thiện hệ thống.

## 5. Nhật ký góp ý theo trang

**Cách tra cứu:** PDF trang 18 tương ứng trang in 1; từ đó trở đi số trang in = số trang PDF − 17. Các trang đầu dùng số La Mã hoặc không đánh số. Cột/cụm “Gốc” là đoạn nhận diện, có thể chỉ là một phần câu, tiêu đề hoặc ô bảng; khi chỉnh sửa phải đọc toàn bộ câu/ô tương ứng. Không áp dụng máy móc từng chuỗi văn bản vào nguồn LaTeX.

Mức độ:
- **Cần xác nhận (C):** lỗi cần đối chiếu hoặc điểm giới hạn quan trọng không được làm sai; không phải khẳng định rằng kỹ thuật trong mã lỗi.
- **Nên sửa (M):** thuật ngữ, cấu trúc câu, nội dung diễn đạt thiếu tự nhiên hoặc dễ hiểu sai.
- **Nhỏ (m):** dấu câu, trình bày, nhất quán hình thức.


**Số mục góp ý:** 389 trên 108/108 trang PDF; một mục có thể bao gồm nhiều chỉnh sửa liên quan. Các lỗi lặp được xử lý thêm qua bảng thuật ngữ và danh sách từ khóa ở Mục 6.


### Bìa (2 mục)


#### PDF 1 · Trang in không đánh số

- **[C] Gốc:** “student.example@sis.hust.edu.vn (Email minh họa, cần thay trước khi nộp)”
  - **Đề xuất:** Thay bằng địa chỉ email sinh viên chính thức; xóa dòng ghi chú minh họa.
  - **Lý do:** Thông tin bìa cần xác nhận, không tự điền.


#### PDF 2 · Trang in không đánh số

- **[C] Gốc:** “student.example@sis.hust.edu.vn (Email minh họa, cần thay trước khi nộp)”
  - **Đề xuất:** Thay đồng bộ với bìa chính.
  - **Lý do:** Kiểm tra tên ngành, khoa, trường và mẫu bìa HUST; không tự sửa danh xưng.


### Lời cảm ơn và tóm tắt (7 mục)


#### PDF 3 · Trang in i

- **[M] Gốc:** “Em trân trọng những góp ý giúp tiếp tục hoàn thiện công việc này.”
  - **Đề xuất:** Em xin trân trọng tiếp thu những ý kiến đóng góp để tiếp tục hoàn thiện đồ án.
  - **Lý do:** Cách kết lời cảm ơn tự nhiên hơn.


#### PDF 4 · Trang in ii

- **[M] Gốc:** “Đòi hỏi phối hợp giữa thông tin phòng, số lượng khả dụng theo ngày và giao dịch tài chính.”
  - **Đề xuất:** Đòi hỏi sự phối hợp giữa thông tin phòng, số lượng phòng khả dụng theo từng ngày và các giao dịch tài chính.
  - **Lý do:** Tránh thiếu danh từ trung tâm.

- **[M] Gốc:** “Khi nhiều khách cùng chọn phòng cuối”
  - **Đề xuất:** Khi nhiều khách cùng yêu cầu đặt phòng trong khi chỉ còn một phòng
  - **Lý do:** Phân biệt chọn và giữ/đặt thực tế.

- **[M] Gốc:** “Kiến trúc đơn khối mô-đun”
  - **Đề xuất:** Kiến trúc nguyên khối mô-đun (modular monolith)
  - **Lý do:** Chuẩn hóa xuyên suốt; xem bản viết lại toàn bộ phía dưới.

- **[M] Gốc:** “Định danh thao tác, nghĩa vụ hoàn tiền bền vững, khóa thuê và đối soát”
  - **Đề xuất:** Định danh duy nhất cho thao tác, lưu trữ nghĩa vụ hoàn tiền, cơ chế khóa có thời hạn và đối soát giao dịch
  - **Lý do:** Tránh dịch sát từ; không hàm ý tính duy nhất toàn cục nếu phạm vi theo người dùng.

- **[M] Gốc:** “Các thí nghiệm tranh chấp, hoàn tiền, tải đã lưu trữ”
  - **Đề xuất:** Các kết quả thực nghiệm về xử lý yêu cầu đồng thời, hoàn tiền và kiểm thử tải đã được lưu trữ
  - **Lý do:** Phân biệt thí nghiệm với dữ liệu kết quả đã lưu.


#### PDF 5 · Trang in iii

- **[M] Gốc:** “The principal contribution is connecting the booking experience to explicit transaction boundaries and verifiable recovery procedures.”
  - **Đề xuất:** The principal contribution is the integration of the booking workflow with explicit transaction boundaries and verifiable recovery procedures.
  - **Lý do:** Abstract tiếng Anh ngoài phạm vi chính; đồng bộ ý với tóm tắt tiếng Việt, không thêm kết quả.


### Mục lục, danh mục hình/bảng và thuật ngữ (15 mục)


#### PDF 6 · Trang in iv

- **[M] Gốc:** “Các rủi ro về tồn phòng và giao dịch tài chính”
  - **Đề xuất:** Các rủi ro trong quản lý số lượng phòng và giao dịch tài chính
  - **Lý do:** Cập nhật tiêu đề nguồn, tự sinh lại mục lục.


#### PDF 7 · Trang in v

- **[M] Gốc:** “Đơn khối mô-đun”
  - **Đề xuất:** Kiến trúc nguyên khối mô-đun
  - **Lý do:** Cập nhật tiêu đề nguồn, không chỉnh PDF trực tiếp.


#### PDF 8 · Trang in vi

- **[M] Gốc:** “Các lớp mô hình trọng tâm”
  - **Đề xuất:** Các mô hình dữ liệu chính
  - **Lý do:** Thuật ngữ sát nội dung Sequelize.


#### PDF 9 · Trang in vii

- **[M] Gốc:** “Đe dọa tính hợp lệ và khả năng tái lập”
  - **Đề xuất:** Các yếu tố ảnh hưởng đến tính hợp lệ và khả năng tái lập
  - **Lý do:** Tên đề mục bớt dịch máy.


#### PDF 10 · Trang in viii

- **[M] Gốc:** “Hợp đồng API và chuyển trạng thái”
  - **Đề xuất:** Đặc tả API và chuyển đổi trạng thái
  - **Lý do:** Thay tên phụ lục tại nguồn nếu muốn ưu tiên dễ hiểu.


#### PDF 11 · Trang in ix

- **[M] Gốc:** “Quy trình tải và kiểm chứng tài chính”
  - **Đề xuất:** Quy trình kiểm thử tải và kiểm chứng giao dịch tài chính
  - **Lý do:** Bổ sung danh từ chỉ hoạt động.


#### PDF 12 · Trang in x

- **[M] Gốc:** “Hình chiếu vòng đời booking phổ biến”
  - **Đề xuất:** Sơ đồ các trạng thái chính của đơn đặt phòng
  - **Lý do:** Sửa caption nguồn, sinh lại danh mục hình.


#### PDF 13 · Trang in xi

- **[M] Gốc:** “Hình chiếu trạng thái xử lý hoàn tiền”
  - **Đề xuất:** Sơ đồ các trạng thái xử lý hoàn tiền
  - **Lý do:** Nhãn ngắn gọn, đúng bản chất.


#### PDF 14 · Trang in xii

- **[M] Gốc:** “Hợp đồng UC-01”
  - **Đề xuất:** Đặc tả ca sử dụng UC-01
  - **Lý do:** Đồng bộ Bảng 2.4–2.9 và danh mục bảng.


#### PDF 15 · Trang in xiii

- **[M] Gốc:** “Baseline đọc cục bộ lịch sử, độ trễ ms”
  - **Đề xuất:** Kết quả kiểm thử tải đọc cơ sở trong môi trường cục bộ (đã lưu), độ trễ (ms)
  - **Lý do:** Bản dịch baseline theo ngữ cảnh; tránh ghép danh từ.


#### PDF 16 · Trang in xiv

- **[M] Gốc:** “Protocol tối thiểu cho lần chạy mới”
  - **Đề xuất:** Quy trình tối thiểu cho lần thực nghiệm mới
  - **Lý do:** Tiếng Việt thống nhất.


#### PDF 17 · Trang in xv

- **[M] Gốc:** “Thử lại không tạo hiệu ứng nghiệp vụ ngoài ý định”
  - **Đề xuất:** Tính lũy đẳng — thực hiện lại cùng thao tác không gây thêm tác động nghiệp vụ so với thực hiện một lần
  - **Lý do:** Định nghĩa, không đánh đồng với mọi thao tác thử lại.

- **[M] Gốc:** “Chi trả từ nhà cung cấp về ngân hàng”
  - **Đề xuất:** Chi trả từ nhà cung cấp dịch vụ thanh toán đến tài khoản ngân hàng
  - **Lý do:** Phân biệt transfer và payout nội bộ.

- **[M] Gốc:** “Bản chụp dữ liệu tại thời điểm chấp nhận”
  - **Đề xuất:** Bản ghi dữ liệu tại một thời điểm (ví dụ, điều khoản tại thời điểm khách chấp nhận)
  - **Lý do:** Snapshot tìm kiếm không phải lúc khách chấp nhận.

- **[M] Gốc:** “Các bút toán tuân thủ điều kiện cân bằng”
  - **Đề xuất:** Sổ cái tài chính — hệ thống ghi nhận các bút toán tài chính; mỗi nhóm bút toán trong Trestay phải cân bằng
  - **Lý do:** Không đồng nhất đối tượng sổ cái và một tính chất.


### Chương 1 — Giới thiệu đề tài (20 mục)


#### PDF 18 · Trang in 1

- **[M] Gốc:** “Hệ thống đặt phòng khách sạn phải phối hợp số lượng phòng hữu hạn, quyết định của nhiều bên và các thao tác tài chính có kết quả được trả về bất đồng bộ.”
  - **Đề xuất:** Hệ thống đặt phòng khách sạn phải quản lý số lượng phòng hữu hạn, phối hợp hoạt động của nhiều bên và xử lý các giao dịch tài chính có kết quả được trả về bất đồng bộ.
  - **Lý do:** Động từ rõ đối tượng.

- **[M] Gốc:** “quản lý khả dụng theo ngày”
  - **Đề xuất:** quản lý số lượng phòng khả dụng theo từng ngày
  - **Lý do:** Khả dụng là tính từ nếu không kèm đối tượng.

- **[M] Gốc:** “Trestay tách bước khám phá, giữ phòng tạm thời và tạo đặt phòng”
  - **Đề xuất:** Trestay tách quy trình tìm kiếm phòng, giữ phòng tạm thời và tạo đơn đặt phòng
  - **Lý do:** Đổi “khám phá” và “tạo đặt phòng”.

- **[M] Gốc:** “rủi ro nhất quán cụ thể”
  - **Đề xuất:** nguy cơ mất tính nhất quán dữ liệu
  - **Lý do:** Cách nói tự nhiên.

- **[M] Gốc:** “việc chỉ chấp nhận những đêm còn phòng cũng tạo ra một phân bổ không hoàn chỉnh”
  - **Đề xuất:** nếu chỉ giữ phòng ở những đêm còn khả dụng, hệ thống không đáp ứng được toàn bộ thời gian lưu trú
  - **Lý do:** Diễn giải theo nghiệp vụ.

- **[M] Gốc:** “Hết thời gian chờ có thể để lại kết quả chưa xác định”
  - **Đề xuất:** Khi yêu cầu hết thời gian chờ phản hồi, hệ thống có thể chưa xác định được kết quả xử lý của nhà cung cấp
  - **Lý do:** Tách timeout với kết luận thất bại.


#### PDF 19 · Trang in 2

- **[M] Gốc:** “cần bản ghi rõ ràng cùng đường phục hồi”
  - **Đề xuất:** cần lưu thông tin trạng thái và có quy trình phục hồi sau sự cố
  - **Lý do:** Tránh “đường phục hồi”.

- **[M] Gốc:** “Sự tồn tại của chúng thể hiện cơ chế triển khai và ý định kiểm chứng, chưa phải bảo đảm độ tin cậy đã được đo độc lập”
  - **Đề xuất:** Các kiểm thử này cho thấy những cơ chế đã được triển khai và các tình huống cần kiểm chứng, nhưng không thay thế kết quả đánh giá độ tin cậy độc lập.
  - **Lý do:** Giữ giới hạn bằng chứng.

- **[M] Gốc:** “Khách khám phá cơ sở lưu trú, chọn ưu đãi phòng, tạo và theo dõi đặt phòng”
  - **Đề xuất:** Khách tìm kiếm cơ sở lưu trú, lựa chọn phòng và mức giá phù hợp, tạo và theo dõi đơn đặt phòng
  - **Lý do:** Không đồng nhất offer với khuyến mại.

- **[M] Gốc:** “phương tiện, khuyến mại, thông báo và phân tích”
  - **Đề xuất:** hình ảnh và tệp đính kèm, khuyến mại, thông báo và phân tích dữ liệu
  - **Lý do:** Media không nên dịch là “phương tiện” trong ngữ cảnh này.

- **[M] Gốc:** “mà chưa có kết quả kiểm chứng hiện tại, tái lập được trong báo cáo”
  - **Đề xuất:** nhưng chưa có kết quả kiểm chứng có thể tái lập trong phạm vi báo cáo này.
  - **Lý do:** Gọn và rõ.

- **[M] Gốc:** “bảo toàn ràng buộc tồn phòng”
  - **Đề xuất:** duy trì các ràng buộc về số lượng phòng
  - **Lý do:** Phân biệt tổng, đã giữ, đã đặt và khả dụng.


#### PDF 20 · Trang in 3

- **[M] Gốc:** “Ba câu hỏi đánh giá định hướng phần thực nghiệm.”
  - **Đề xuất:** Phần thực nghiệm được xây dựng nhằm trả lời ba câu hỏi sau.
  - **Lý do:** Câu dẫn mạch lạc.

- **[M] Gốc:** “các tình huống tranh chấp được chọn có bảo toàn tồn phòng và tính duy nhất của đặt phòng hay không”
  - **Đề xuất:** trong các tình huống xử lý yêu cầu đồng thời đã chọn, hệ thống có duy trì các ràng buộc về số lượng phòng và tránh tạo đơn đặt phòng trùng lặp hay không
  - **Lý do:** Diễn đạt câu hỏi cụ thể; tránh khẳng định duy nhất toàn bộ hệ thống.

- **[M] Gốc:** “MySQL lưu dữ liệu giao dịch và dữ liệu tìm kiếm; Redis hỗ trợ hạ tầng hàng đợi và thời gian thực.”
  - **Đề xuất:** MySQL lưu trữ dữ liệu giao dịch và dữ liệu phục vụ tìm kiếm; Redis hỗ trợ hàng đợi tác vụ và các chức năng thời gian thực.
  - **Lý do:** Giữ nội dung báo cáo hiện tại; đối chiếu với source nếu kiến trúc thay đổi.

- **[M] Gốc:** “có điểm khởi tạo riêng nhưng tái sử dụng cùng mã backend”
  - **Đề xuất:** được khởi chạy từ các điểm vào riêng, nhưng sử dụng chung mã nguồn phía máy chủ
  - **Lý do:** Tránh trộn từ.

- **[M] Gốc:** “Phân tích kỹ thuật trình bày điều kiện tồn, phục hồi hoàn tiền, kế toán chi trả và đánh giá tải có giới hạn.”
  - **Đề xuất:** Báo cáo phân tích ràng buộc về số lượng phòng, cơ chế phục hồi hoàn tiền, ghi nhận kế toán khi chi trả và kết quả kiểm thử tải trong phạm vi thực nghiệm.
  - **Lý do:** Đủ đối tượng.


#### PDF 21 · Trang in 4

- **[M] Gốc:** “Chương 2 khôi phục các yêu cầu từ triển khai và đặc tả ca sử dụng chính.”
  - **Đề xuất:** Chương 2 xác định các yêu cầu dựa trên hệ thống đã triển khai và đặc tả các ca sử dụng chính.
  - **Lý do:** Không mô tả ngược quy trình nếu chưa có khảo sát ban đầu.

- **[M] Gốc:** “các cơ chế kỹ thuật khó cùng bằng chứng tương ứng”
  - **Đề xuất:** các bài toán kỹ thuật trọng tâm, giải pháp và kết quả kiểm chứng tương ứng
  - **Lý do:** Tránh “khó” chủ quan.

- **[M] Gốc:** “Phạm vi trên liên kết hành vi người dùng với những ràng buộc bảo đảm ý nghĩa của bản ghi đặt phòng.”
  - **Đề xuất:** Phạm vi nghiên cứu bao gồm cả quy trình đặt phòng của người dùng và các ràng buộc về tính nhất quán của dữ liệu.
  - **Lý do:** Nêu nội dung cụ thể.


### Chương 2 — Khảo sát và phân tích yêu cầu (63 mục)


#### PDF 22 · Trang in 5

- **[M] Gốc:** “ranh giới nghiệp vụ và hợp đồng hành vi”
  - **Đề xuất:** phạm vi nghiệp vụ và các yêu cầu về hành vi của hệ thống
  - **Lý do:** Cụm hợp đồng hành vi thiếu tự nhiên.

- **[M] Gốc:** “Yêu cầu được khôi phục từ mã nguồn cùng phạm vi dự án”
  - **Đề xuất:** Các yêu cầu được xác định dựa trên mã nguồn và phạm vi dự án
  - **Lý do:** Không dịch reverse-engineered quá sát.

- **[m] Gốc:** “cơ chế triển khai; Cách tiếp cận này”
  - **Đề xuất:** cơ chế triển khai; cách tiếp cận này
  - **Lý do:** Chữ thường sau dấu chấm phẩy; có thể tách thành hai câu.

- **[M] Gốc:** “kết quả cuối cần được quản lý qua cả thanh toán và thời gian lưu trú”
  - **Đề xuất:** đơn đặt phòng tiếp tục được quản lý trong các giai đoạn thanh toán và lưu trú
  - **Lý do:** Giải thích đối tượng.

- **[M] Gốc:** “Bảng 2.1: So sánh giới hạn theo tài liệu công khai”
  - **Đề xuất:** Bảng 2.1: So sánh phạm vi chức năng dựa trên tài liệu công khai
  - **Lý do:** Không xếp hạng sản phẩm.

- **[M] Gốc:** “Bản chụp và báo giá”
  - **Đề xuất:** Lưu điều khoản tại thời điểm đặt; tính số tiền khi hủy
  - **Lý do:** Làm rõ báo giá là tính toán điều kiện và tiền. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)


#### PDF 23 · Trang in 6

- **[M] Gốc:** “tác động tài chính có đường đối soát”
  - **Đề xuất:** các giao dịch tài chính được ghi nhận để phục vụ đối soát
  - **Lý do:** Tránh “đường đối soát”.

- **[M] Gốc:** “quy tắc miền”
  - **Đề xuất:** quy tắc nghiệp vụ
  - **Lý do:** Từ domain dùng khi mô tả phân chia kiến trúc; quy tắc business dùng nghiệp vụ.

- **[M] Gốc:** “Cơ sở trực tiếp của đặc tả là tuyến API, dịch vụ nghiệp vụ, mô hình dữ liệu và kiểm thử.”
  - **Đề xuất:** Đặc tả được xây dựng dựa trên các điểm cuối API, dịch vụ nghiệp vụ, mô hình dữ liệu và các ca kiểm thử.
  - **Lý do:** Động từ rõ.

- **[M] Gốc:** “giải phóng tồn ngay trong giao dịch nhưng chỉ tạo nghĩa vụ hoàn tiền để worker xử lý sau”
  - **Đề xuất:** giải phóng số phòng đã đặt trong giao dịch, đồng thời ghi nhận nghĩa vụ hoàn tiền để tiến trình xử lý nền thực hiện sau
  - **Lý do:** Không khẳng định đã hoàn tiền khi hủy.

- **[M] Gốc:** “quyết định quyền ở backend”
  - **Đề xuất:** kiểm tra quyền tại máy chủ
  - **Lý do:** Tránh dịch sát.


#### PDF 24 · Trang in 7

- **[M] Gốc:** “Đối tượng nhà cung cấp”
  - **Đề xuất:** Thông tin giao dịch tại nhà cung cấp dịch vụ thanh toán đã được đối chiếu
  - **Lý do:** Cột phạm vi dữ liệu. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “bản ghi thuộc sở hữu”
  - **Đề xuất:** đơn đặt phòng thuộc sở hữu của khách
  - **Lý do:** Chủ thể rõ.


#### PDF 25 · Trang in 8

- **[M] Gốc:** “tìm đề nghị hợp lệ”
  - **Đề xuất:** tìm phòng phù hợp với điều kiện lưu trú
  - **Lý do:** Offer không phải đề nghị trong mọi ngữ cảnh.

- **[M] Gốc:** “Quản lý tồn phòng và lưu trú”
  - **Đề xuất:** Quản lý số lượng phòng và quá trình lưu trú
  - **Lý do:** Sửa nhãn sơ đồ.


#### PDF 26 · Trang in 9

- **[M] Gốc:** “điều khoản đã chụp”
  - **Đề xuất:** điều khoản được lưu tại thời điểm đặt phòng
  - **Lý do:** Ưu tiên mô tả hành động.

- **[M] Gốc:** “ngoại lệ”
  - **Đề xuất:** trường hợp ngoại lệ hoặc trường hợp cần xử lý thủ công
  - **Lý do:** Tùy nội dung câu gốc; không dịch ngoại lệ thành lỗi chung.


#### PDF 27 · Trang in 10

- **[M] Gốc:** “Phân rã ca sử dụng quản lý tồn phòng”
  - **Đề xuất:** Phân rã ca sử dụng quản lý số lượng phòng
  - **Lý do:** Đồng bộ tiêu đề, chú thích hình.

- **[M] Gốc:** “trong ngữ cảnh khách sạn”
  - **Đề xuất:** trong phạm vi khách sạn mà người dùng được cấp quyền
  - **Lý do:** Nêu rõ phạm vi phân quyền.


#### PDF 28 · Trang in 11

- **[M] Gốc:** “Xem booking và lưu trú”
  - **Đề xuất:** Xem đơn đặt phòng và thông tin lưu trú
  - **Lý do:** Nhãn sơ đồ tiếng Việt.

- **[M] Gốc:** “lập và xử lý khoản chi trả theo điều kiện đủ”
  - **Đề xuất:** lập và xử lý khoản chi trả khi đáp ứng các điều kiện quy định
  - **Lý do:** Trật tự từ.


#### PDF 29 · Trang in 12

- **[M] Gốc:** “Các quyền toàn cục được kiểm tra ở backend.”
  - **Đề xuất:** Máy chủ kiểm tra quyền quản trị ở cấp toàn hệ thống.
  - **Lý do:** Chủ thể.


#### PDF 30 · Trang in 13

- **[M] Gốc:** “Khi có cạnh tranh, khách nhận phản hồi để chọn lại; giao dịch thất bại không để lại phân bổ cho một phần kỳ lưu trú.”
  - **Đề xuất:** Khi nhiều khách cùng yêu cầu giữ phòng và số lượng phòng không còn đủ, hệ thống thông báo để khách chọn lại. Nếu giao dịch thất bại, hệ thống không giữ phòng cho bất kỳ đêm nào trong kỳ lưu trú.
  - **Lý do:** Điều kiện cụ thể, giữ ý nguyên tử.

- **[M] Gốc:** “nhưng giữ ranh giới giữa chức năng được triển khai và mức đánh giá”
  - **Đề xuất:** nhưng vẫn phân biệt chức năng đã triển khai với phạm vi kiểm chứng
  - **Lý do:** Gọn.


#### PDF 31 · Trang in 14

- **[M] Gốc:** “Chấp nhận điều khoản; tạo booking”
  - **Đề xuất:** Chấp nhận điều khoản và tạo đơn đặt phòng
  - **Lý do:** Nhãn hình.

- **[M] Gốc:** “Thông báo xung đột”
  - **Đề xuất:** Thông báo không đủ phòng
  - **Lý do:** Trường hợp cụ thể của nhánh “Không”.


#### PDF 32 · Trang in 15

- **[M] Gốc:** “Tìm khách sạn có offer phủ đủ kỳ lưu trú”
  - **Đề xuất:** Tìm khách sạn có lựa chọn phòng khả dụng trong toàn bộ kỳ lưu trú
  - **Lý do:** FR-01.

- **[M] Gốc:** “Tạo booking gắn với ý định yêu cầu”
  - **Đề xuất:** Tạo đơn đặt phòng gắn với định danh của yêu cầu
  - **Lý do:** FR-04; xác nhận phạm vi idempotency.

- **[M] Gốc:** “Báo giá hủy có thời hạn theo snapshot”
  - **Đề xuất:** Tính số tiền khi hủy dựa trên điều khoản đã lưu; kết quả có thời hạn
  - **Lý do:** FR-07.

- **[M] Gốc:** “Lưu media và biến thể có trạng thái xử lý”
  - **Đề xuất:** Lưu tệp đa phương tiện và các phiên bản đã qua xử lý, có theo dõi trạng thái
  - **Lý do:** FR-16.

- **[M] Gốc:** “tổng số lần đã dùng và đang dành cần được kiểm tra khi khóa dữ liệu”
  - **Đề xuất:** cần khóa bản ghi và kiểm tra tổng số lượt đã sử dụng cùng số lượt đang được giữ trước khi chấp nhận mã
  - **Lý do:** Câu nghiệp vụ dễ hiểu.

- **[M] Gốc:** “vòng đời reserve/redeem/release”
  - **Đề xuất:** vòng đời giữ lượt, xác nhận sử dụng và giải phóng lượt (reserve/redeem/release)
  - **Lý do:** Giữ tên trạng thái nếu cần.


#### PDF 33 · Trang in 16

- **[M] Gốc:** “tiêu chí đúng là bản ghi và quyền đọc theo hội thoại/người nhận”
  - **Đề xuất:** tiêu chí về tính đúng đắn bao gồm việc lưu bản ghi và kiểm tra quyền đọc theo hội thoại hoặc người nhận
  - **Lý do:** Cách diễn đạt học thuật.

- **[M] Gốc:** “tốc độ đẩy socket”
  - **Đề xuất:** độ trễ gửi thông báo qua Socket.IO
  - **Lý do:** Nếu đúng phép đo; không đổi thành throughput.

- **[M] Gốc:** “Nội dung liên kết sâu cần đưa người nhận tới tài nguyên vẫn được backend cấp quyền.”
  - **Đề xuất:** Liên kết trực tiếp trong thông báo chỉ được dẫn đến tài nguyên mà người nhận có quyền truy cập.
  - **Lý do:** Deep link.

- **[M] Gốc:** “Dữ liệu mô tả và phương tiện”
  - **Đề xuất:** Dữ liệu mô tả và tệp đa phương tiện
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “lấy tồn khả dụng nhỏ nhất trong các đêm”
  - **Đề xuất:** xác định số phòng khả dụng nhỏ nhất trong tất cả các đêm
  - **Lý do:** Sát phép tính min.

- **[M] Gốc:** “Ví dụ tồn ba và một phòng ở hai đêm không đáp ứng yêu cầu hai phòng dù tổng theo đêm bằng bốn.”
  - **Đề xuất:** Ví dụ, nếu đêm thứ nhất còn ba phòng và đêm thứ hai chỉ còn một phòng, hệ thống không thể đáp ứng yêu cầu đặt hai phòng trong cả hai đêm.
  - **Lý do:** Không dùng tổng 4 như số phòng phân bổ.


#### PDF 34 · Trang in 17

- **[M] Gốc:** “Hợp đồng UC-01”
  - **Đề xuất:** Đặc tả ca sử dụng UC-01
  - **Lý do:** Tất cả bảng UC.

- **[M] Gốc:** “Tiền điều kiện”
  - **Đề xuất:** Điều kiện trước / Điều kiện sau
  - **Lý do:** “Tiền điều kiện/hậu điều kiện” cũng chấp nhận được; chọn một hệ thuật ngữ nhất quán. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Yêu cầu phủ mọi đêm, đủ sức chứa và thống nhất tiền tệ”
  - **Đề xuất:** Kiểm tra số phòng khả dụng cho tất cả các đêm, sức chứa và sự nhất quán về đơn vị tiền tệ
  - **Lý do:** Đặc tả.

- **[M] Gốc:** “tạo hold và tăng tồn giữ trong giao dịch”
  - **Đề xuất:** tạo bản ghi giữ phòng và tăng số phòng đang giữ trong cùng giao dịch
  - **Lý do:** FR/UC phải nhất quán với thuật toán.

- **[C] Gốc:** “mặc định mười lăm phút”
  - **Đề xuất:** Giữ nguyên 15 phút nếu đúng với cấu hình được đánh giá; xác nhận với mã nguồn, tài liệu và ảnh giao diện.
  - **Lý do:** Thông số cần đối chiếu, không tự đổi.

- **[M] Gốc:** “so dấu vân tay giá nếu được cung cấp”
  - **Đề xuất:** đối chiếu mã nhận diện báo giá (pricing fingerprint) nếu được cung cấp
  - **Lý do:** Không khẳng định là chữ ký số.

- **[M] Gốc:** “Nội dung khác dùng lại cùng khóa bị từ chối; kết quả hoàn tất có thể được phát lại.”
  - **Đề xuất:** Yêu cầu sử dụng lại cùng khóa với nội dung khác bị từ chối; nếu yêu cầu cũ đã xử lý xong, hệ thống có thể trả lại kết quả đã lưu.
  - **Lý do:** Nói rõ chủ thể.


#### PDF 35 · Trang in 18

- **[M] Gốc:** “Webhook được kiểm chữ ký trên nội dung gốc và nhận xử lý bằng mã sự kiện”
  - **Đề xuất:** Hệ thống xác minh chữ ký webhook trên nội dung gốc và dùng mã sự kiện để xác định quyền xử lý.
  - **Lý do:** Phân biệt xác minh và nhận xử lý.

- **[M] Gốc:** “điều hướng trở về chỉ cập nhật trải nghiệm giao diện”
  - **Đề xuất:** việc chuyển hướng người dùng về ứng dụng chỉ phục vụ hiển thị, không xác nhận thanh toán thành công
  - **Lý do:** Giữ giới hạn.

- **[M] Gốc:** “Điểm vào webhook đứng trước bộ phân tích JSON thông thường”
  - **Đề xuất:** Tuyến tiếp nhận webhook được cấu hình trước middleware phân tích JSON thông thường
  - **Lý do:** Bảo toàn raw body.

- **[M] Gốc:** “Hủy lặp trả lại quyết định đã lưu khi bản ghi chứa quyết định hủy”
  - **Đề xuất:** Khi yêu cầu hủy được gửi lại và quyết định hủy đã được lưu, hệ thống trả về quyết định đó
  - **Lý do:** Định ngữ.


#### PDF 36 · Trang in 19

- **[M] Gốc:** “phần tiền còn hoàn”
  - **Đề xuất:** số tiền còn đủ điều kiện hoàn trả
  - **Lý do:** Cụ thể.

- **[M] Gốc:** “giải phóng tồn, tạo nghĩa vụ và sự kiện bền vững”
  - **Đề xuất:** giải phóng số phòng đã đặt, ghi nhận nghĩa vụ hoàn tiền và lưu sự kiện trong cơ sở dữ liệu
  - **Lý do:** Không dịch durable thành bền vững.

- **[M] Gốc:** “Booking bị hủy độc lập với tiến độ hoàn tiền; truy vấn được cả hai”
  - **Đề xuất:** Trạng thái hủy đơn đặt phòng được ghi nhận độc lập với trạng thái hoàn tiền; người dùng có thể tra cứu cả hai.
  - **Lý do:** Chủ thể và hai trạng thái.

- **[M] Gốc:** “không cho quản trị ghi bộ đếm giữ/đặt trực tiếp”
  - **Đề xuất:** không cho phép quản trị viên cập nhật trực tiếp số phòng đang giữ hoặc đã đặt
  - **Lý do:** Tránh danh từ ghép.


#### PDF 37 · Trang in 20

- **[M] Gốc:** “đường quản trị”
  - **Đề xuất:** luồng xử lý của chức năng quản trị
  - **Lý do:** Chuẩn hóa write path theo nghĩa.

- **[C] Gốc:** “điều kiện đang được kiểm tra ở đường quản trị”
  - **Đề xuất:** Chức năng quản trị hiện chỉ kiểm tra số phòng đã đặt khi giảm số phòng phân bổ, chưa kiểm tra cả số phòng đang giữ.
  - **Lý do:** Phải giữ hạn chế này; không sửa văn phong thành lời khẳng định toàn hệ thống không overbooking.

- **[M] Gốc:** “Loại nghĩa vụ hoàn tiền đang mở; nhóm theo khách sạn/chủ/tiền tệ”
  - **Đề xuất:** Loại các đơn có nghĩa vụ hoàn tiền chưa hoàn tất; nhóm theo khách sạn, chủ cơ sở và loại tiền tệ
  - **Lý do:** Xác nhận điều kiện chính xác trong code.

- **[M] Gốc:** “không đồng nhất với ngân hàng đã trả”
  - **Đề xuất:** không đồng nghĩa với việc tiền đã được chuyển đến tài khoản ngân hàng của chủ cơ sở
  - **Lý do:** Phân biệt transfer/bank payout.

- **[M] Gốc:** “chi tiêu cùng số dư và phân bổ cùng booking nhiều lần”
  - **Đề xuất:** sử dụng trùng một phần số dư và đưa cùng đơn đặt phòng vào nhiều khoản chi trả
  - **Lý do:** Diễn đạt cơ chế.


#### PDF 38 · Trang in 21

- **[M] Gốc:** “Tồn không âm; tổng giữ và đặt”
  - **Đề xuất:** Số lượng phòng không âm; tổng số phòng đang giữ và đã đặt không vượt tổng số phòng phân bổ; giữ phòng thành công cho toàn bộ kỳ lưu trú
  - **Lý do:** NFR-01; tách mục nếu cần. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Thử lại không tạo booking/hiệu”
  - **Đề xuất:** Thử lại cùng yêu cầu không tạo thêm đơn đặt phòng hoặc tác động nghiệp vụ ngoài dự kiến
  - **Lý do:** NFR-02. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Nghĩa vụ tiền và sổ cái phục hồi”
  - **Đề xuất:** Có thể phục hồi xử lý nghĩa vụ tài chính và đối soát sổ cái
  - **Lý do:** NFR-03. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Một kiểm thử đạt được hiểu trong phạm vi dữ liệu, đường thực thi và môi trường đã chạy”
  - **Đề xuất:** Kết quả đạt của mỗi ca kiểm thử chỉ có giá trị trong phạm vi dữ liệu, luồng xử lý và môi trường đã sử dụng
  - **Lý do:** Giữ bằng chứng.

- **[M] Gốc:** “RQ2 dùng sự tương ứng nghĩa vụ/hiệu ứng/sổ cái”
  - **Đề xuất:** RQ2 đánh giá sự tương ứng giữa nghĩa vụ tài chính, giao dịch thực tế đã ghi nhận và các bút toán trong sổ cái
  - **Lý do:** “Thực tế” là tại mô phỏng nếu thí nghiệm dùng simulator.


### Chương 3 — Nền tảng lý thuyết và công nghệ (32 mục)


#### PDF 39 · Trang in 22

- **[M] Gốc:** “đường phụ thuộc và quyền sở hữu dữ liệu”
  - **Đề xuất:** mối quan hệ phụ thuộc và trách nhiệm quản lý dữ liệu
  - **Lý do:** Ownership không phải pháp lý.

- **[M] Gốc:** “inventory giữ hoặc giải phóng phòng”
  - **Đề xuất:** mô-đun quản lý số lượng phòng thực hiện giữ hoặc giải phóng phòng
  - **Lý do:** Chú thích identifier nếu cần.

- **[M] Gốc:** “gọi mỗi thư mục là một microservice sẽ làm sai mô hình lỗi”
  - **Đề xuất:** không nên xem mỗi mô-đun là một dịch vụ vi mô độc lập, vì chúng vẫn dùng chung mã nguồn, lược đồ và tài nguyên
  - **Lý do:** Tránh nói chuyện với người đọc.

- **[M] Gốc:** “nhóm kết nối và bảng nóng trở thành tài nguyên chung”
  - **Đề xuất:** nhóm kết nối cơ sở dữ liệu và các bảng có tần suất truy cập cao trở thành tài nguyên dùng chung
  - **Lý do:** Hot tables.


#### PDF 40 · Trang in 23

- **[M] Gốc:** “Dùng chung theo mô-đun”
  - **Đề xuất:** Kiến trúc nguyên khối mô-đun
  - **Lý do:** Đối sánh chính xác tiêu đề bảng.

- **[M] Gốc:** “Miền cần độc lập đã có bằng”
  - **Đề xuất:** Các miền nghiệp vụ có nhu cầu mở rộng hoặc triển khai độc lập đã được xác định bằng thực nghiệm
  - **Lý do:** Không mặc định microservices luôn tốt hơn. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Bất biến, nguyên tử và quyết định tại thao tác ghi”
  - **Đề xuất:** Ràng buộc bất biến, tính nguyên tử và kiểm tra điều kiện khi ghi
  - **Lý do:** Tên mục đầy đủ.

- **[M] Gốc:** “Nguyên tử yêu cầu các thay đổi trong một thao tác được ghi cùng nhau hoặc hoàn tác cùng nhau.”
  - **Đề xuất:** Tính nguyên tử yêu cầu toàn bộ thay đổi trong một giao dịch được ghi nhận thành công hoặc được hoàn tác.
  - **Lý do:** Đúng thuật ngữ atomicity.

- **[M] Gốc:** “Phần chứng minh trong Chương 5 chỉ xét các hàm được kiểm tra và giả thiết về cách gọi.”
  - **Đề xuất:** Lập luận tại Chương 5 chỉ áp dụng cho các hàm được phân tích, với các giả thiết về cách gọi đã nêu.
  - **Lý do:** “Chứng minh” quá mạnh nếu chỉ lập luận cục bộ.


#### PDF 41 · Trang in 24

- **[M] Gốc:** “Trong đường hủy booking”
  - **Đề xuất:** Trong luồng xử lý hủy đơn đặt phòng
  - **Lý do:** Chuẩn hóa.

- **[M] Gốc:** “lỗi khóa chết và chờ khóa của MySQL”
  - **Đề xuất:** lỗi khóa chết (deadlock) và lỗi hết thời gian chờ khóa của MySQL
  - **Lý do:** Chính xác.

- **[M] Gốc:** “nhấn nút lại, mất phản hồi hoặc gửi lại tự động”
  - **Đề xuất:** người dùng nhấn nút nhiều lần, hệ thống không nhận được phản hồi hoặc yêu cầu được tự động gửi lại
  - **Lý do:** Nêu chủ thể.

- **[M] Gốc:** “khử trùng lặp vô thời hạn”
  - **Đề xuất:** ngăn xử lý trùng lặp vô thời hạn
  - **Lý do:** Đọc dễ.

- **[M] Gốc:** “Nghĩa vụ bền vững và tín hiệu thực thi”
  - **Đề xuất:** Lưu trữ nghĩa vụ và kích hoạt xử lý bất đồng bộ
  - **Lý do:** Tiêu đề rõ.


#### PDF 42 · Trang in 25

- **[M] Gốc:** “hiệu ứng SQL và nhà cung cấp”
  - **Đề xuất:** các thay đổi trong cơ sở dữ liệu SQL và giao dịch tại nhà cung cấp
  - **Lý do:** Phân biệt tác động nội bộ/ngoài.

- **[M] Gốc:** “Sự kiện đầu vào được lưu và nhận xử lý có khóa thuê”
  - **Đề xuất:** Sự kiện đầu vào được lưu; tiến trình chỉ được nhận xử lý khi có quyền xử lý trong một thời hạn xác định.
  - **Lý do:** Lease; không mặc định mutex Redis.

- **[M] Gốc:** “Trạng thái chưa xác định và lịch đối soát giải quyết khoảng giữa hai lựa chọn này.”
  - **Đề xuất:** Trạng thái chưa xác định cùng lịch đối soát cho phép hệ thống tiếp tục xác minh kết quả mà không thực hiện lại thao tác một cách thiếu kiểm soát.
  - **Lý do:** Nêu cơ chế.

- **[M] Gốc:** “trạng thái cần chú ý thủ công”
  - **Đề xuất:** trạng thái cần xem xét thủ công (needs_attention)
  - **Lý do:** Dùng đúng mã enum.

- **[M] Gốc:** “ranh giới adapter”
  - **Đề xuất:** tại lớp tích hợp với nhà cung cấp (adapter)
  - **Lý do:** Ngữ cảnh đổi đơn vị.


#### PDF 43 · Trang in 26

- **[M] Gốc:** “Thông lượng đạt phải được đọc cùng tải được đề nghị.”
  - **Đề xuất:** Thông lượng thực tế cần được đánh giá cùng với tốc độ gửi yêu cầu mục tiêu.
  - **Lý do:** Offered/achieved.

- **[M] Gốc:** “gây bỏ lượt”
  - **Đề xuất:** làm phát sinh các lượt lặp bị bỏ qua (dropped iterations)
  - **Lý do:** Không đồng nhất lượt lặp bị bỏ với HTTP request failed.

- **[M] Gốc:** “một thí nghiệm báo độ trễ đẹp nhưng không gửi đủ tải”
  - **Đề xuất:** một thí nghiệm có độ trễ thấp nhưng không tạo được mức tải mục tiêu
  - **Lý do:** Tránh khẩu ngữ.

- **[M] Gốc:** “ba cửa sổ sạch liên tiếp”
  - **Đề xuất:** ba khoảng thời gian liên tiếp đáp ứng tiêu chí phục hồi
  - **Lý do:** Nêu tiêu chí cụ thể nếu nguồn có.

- **[M] Gốc:** “JWT mang tập claim”
  - **Đề xuất:** JWT chứa các trường thông tin (claim)
  - **Lý do:** Giải thích thuật ngữ; giữ RFC và câu về phân quyền.


#### PDF 44 · Trang in 27

- **[M] Gốc:** “Trạng thái trình duyệt cần”
  - **Đề xuất:** Giao diện phải lấy lại trạng thái nghiệp vụ có giá trị xác nhận từ máy chủ
  - **Lý do:** Ô bảng Vue. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Tài chính ngoài và lưu trữ”
  - **Đề xuất:** Stripe — tích hợp thanh toán; lưu trữ đối tượng tương thích S3 — lưu trữ tệp đa phương tiện
  - **Lý do:** Nên tách hai dòng vì vai trò khác nhau. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Nhận dạng ngoài và ánh xạ”
  - **Đề xuất:** quản lý định danh bên ngoài và liên kết với tài khoản người dùng nội bộ
  - **Lý do:** Keycloak. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Sequelize ánh xạ mô hình và truyền transaction.”
  - **Đề xuất:** Sequelize ánh xạ mô hình đối tượng sang cơ sở dữ liệu quan hệ và truyền đối tượng giao dịch giữa các hàm xử lý.
  - **Lý do:** Phân biệt ORM và giao dịch.

- **[M] Gốc:** “Redis/BullMQ hỗ trợ đánh thức công việc và thử lại”
  - **Đề xuất:** Redis và BullMQ hỗ trợ lập lịch, chuyển giao tác vụ và thực hiện lại khi cần
  - **Lý do:** Kiểm tra đúng chức năng trong hệ thống.


#### PDF 45 · Trang in 28

- **[M] Gốc:** “backend vẫn kiểm quyền theo khách sạn”
  - **Đề xuất:** máy chủ vẫn phải kiểm tra quyền trong phạm vi khách sạn
  - **Lý do:** Động từ đầy đủ.

- **[M] Gốc:** “Đồ án giới hạn tiền tệ USD và tách adapter để có thể thay nhà cung cấp.”
  - **Đề xuất:** Hệ thống hiện chỉ hỗ trợ USD và sử dụng lớp tích hợp riêng nhằm giảm sự phụ thuộc vào nhà cung cấp dịch vụ thanh toán.
  - **Lý do:** Không hứa thay thế không cần sửa.

- **[M] Gốc:** “Cấu hình probe tách khởi tạo, kiểm tra sống và khả năng nhận lưu lượng.”
  - **Đề xuất:** Cấu hình kiểm tra trạng thái phân biệt quá trình khởi tạo, trạng thái hoạt động và khả năng tiếp nhận lưu lượng (startup, liveness và readiness probe).
  - **Lý do:** Tên kỹ thuật.


### Chương 4 — Phân tích, thiết kế, triển khai và đánh giá (110 mục)


#### PDF 46 · Trang in 29

- **[M] Gốc:** “lưu trữ tương thích S3 phục vụ đối tượng media”
  - **Đề xuất:** dịch vụ lưu trữ đối tượng tương thích S3 lưu trữ hình ảnh và các tệp đa phương tiện
  - **Lý do:** Không lẫn object với media.

- **[M] Gốc:** “không chiếm cùng vòng đời HTTP”
  - **Đề xuất:** không kéo dài thời gian xử lý yêu cầu HTTP bằng các tác vụ nền
  - **Lý do:** Không ngụ ý cô lập tài nguyên hoàn toàn.

- **[M] Gốc:** “độ tuổi công việc”
  - **Đề xuất:** thời gian tác vụ đã chờ hoặc đang được xử lý
  - **Lý do:** Định nghĩa metric theo code nếu khác nhau.

- **[M] Gốc:** “mất MySQL hoặc lỗi nút chứa thành phần trạng thái”
  - **Đề xuất:** MySQL ngừng hoạt động hoặc nút chứa dịch vụ có trạng thái gặp sự cố
  - **Lý do:** Tránh “mất” thiếu chính xác.


#### PDF 47 · Trang in 30

- **[M] Gốc:** “Các mô-đun booking, inventory, payment và payout giữ vai trò trung tâm trong lập luận nhất quán.”
  - **Đề xuất:** Các mô-đun đặt phòng (booking), quản lý số lượng phòng (inventory), thanh toán (payment) và chi trả (payout) đảm nhiệm các chức năng trọng tâm liên quan đến tính nhất quán dữ liệu.
  - **Lý do:** Giữ tên mô-đun.

- **[M] Gốc:** “payment sở hữu nghĩa vụ thanh toán, hoàn và sổ cái”
  - **Đề xuất:** mô-đun payment quản lý nghĩa vụ thanh toán, hoàn tiền và sổ cái
  - **Lý do:** Động từ trách nhiệm, không “sở hữu”.

- **[M] Gốc:** “tệp tăng vượt mức nền”
  - **Đề xuất:** các tệp mã nguồn có kích thước vượt ngưỡng cơ sở đã thiết lập
  - **Lý do:** Architecture check; xác nhận tiêu chí thật.

- **[M] Gốc:** “truyền transaction là hợp đồng kiến trúc quan trọng”
  - **Đề xuất:** việc truyền cùng đối tượng giao dịch qua các lời gọi giữa mô-đun là một yêu cầu quan trọng của kiến trúc
  - **Lý do:** Rõ hơn.


#### PDF 48 · Trang in 31

- **[M] Gốc:** “Trộn thành công từ xa với”
  - **Đề xuất:** Đồng nhất thành công tại nhà cung cấp với việc ghi giao dịch thành công trong cơ sở dữ liệu nội bộ
  - **Lý do:** Ô điều cần tránh. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Bỏ mất transaction do bên”
  - **Đề xuất:** Không sử dụng đối tượng giao dịch được hàm gọi truyền vào
  - **Lý do:** Ô kho truy vấn. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Ẩn truy vấn trong hàm quyết”
  - **Đề xuất:** Thực hiện truy vấn trong các hàm chỉ nên chứa quy tắc nghiệp vụ thuần túy
  - **Lý do:** Nếu hàm được thiết kế pure function. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)


#### PDF 49 · Trang in 32

- **[M] Gốc:** “Hold giới hạn thời gian giữ; Booking lưu ý định và điều khoản; Transaction liên kết khoản thu; Refund biểu diễn nghĩa vụ hoàn có thể xử lý lại.”
  - **Đề xuất:** Mô hình Hold ghi nhận việc giữ phòng có thời hạn; Booking lưu thông tin đơn đặt phòng và điều khoản; Transaction lưu giao dịch thu tiền; Refund theo dõi nghĩa vụ hoàn tiền và tiến độ xử lý lại khi cần.
  - **Lý do:** Định nghĩa theo model trong hình.

- **[m] Gốc:** “đó. [12].”
  - **Đề xuất:** đó [12].
  - **Lý do:** Thống nhất vị trí trích dẫn IEEE theo template.

- **[M] Gốc:** “cờ chủ cơ sở chính”
  - **Đề xuất:** trường đánh dấu chủ cơ sở chính
  - **Lý do:** Văn phong từ điển dữ liệu.

- **[M] Gốc:** “Phân biệt ràng buộc vật lý với quy tắc dịch vụ”
  - **Đề xuất:** Phân biệt ràng buộc được cơ sở dữ liệu thực thi với quy tắc do tầng dịch vụ kiểm tra
  - **Lý do:** Nói rõ cơ chế.


#### PDF 50 · Trang in 33

- **[M] Gốc:** “Tồn phòng tách theo loại và ngày, chứa tổng, số đã đặt, số đang giữ, giá đêm, tiền tệ và trạng thái mở/đóng.”
  - **Đề xuất:** Dữ liệu số lượng phòng được quản lý theo từng loại phòng và từng ngày, bao gồm tổng số phòng được phân bổ, số phòng đã đặt, số phòng đang giữ, giá mỗi đêm, loại tiền tệ và trạng thái mở hoặc đóng bán.
  - **Lý do:** Đây là đoạn định nghĩa inventory; không thay bằng “phòng khả dụng” duy nhất.

- **[M] Gốc:** “Bảng snapshot tìm kiếm giữ dữ liệu ứng viên để tránh dựng lại toàn bộ danh mục trên từng truy vấn.”
  - **Đề xuất:** Bảng dữ liệu tổng hợp phục vụ tìm kiếm lưu thông tin về các khách sạn ứng viên, nhằm tránh phải tổng hợp lại toàn bộ dữ liệu danh mục cho mỗi truy vấn.
  - **Lý do:** Snapshot/search projection.

- **[M] Gốc:** “Tính đúng của tìm kiếm phụ thuộc độ phủ ngày”
  - **Đề xuất:** Tính đúng đắn của kết quả tìm kiếm phụ thuộc vào việc phòng có đủ số lượng khả dụng trong toàn bộ kỳ lưu trú
  - **Lý do:** Không dịch coverage là độ phủ ngày trong prose.


#### PDF 51 · Trang in 34

- **[M] Gốc:** “Hold giữ thời hạn và các loại phòng được chọn qua bảng chi tiết.”
  - **Đề xuất:** Thực thể Hold lưu thời hạn giữ phòng và liên kết với các loại phòng được chọn qua bảng chi tiết.
  - **Lý do:** Tránh lặp “giữ”.

- **[M] Gốc:** “Cột phòng chính còn tồn tại để tương thích dữ liệu cũ”
  - **Đề xuất:** Trường tham chiếu phòng chính vẫn được duy trì nhằm bảo đảm tương thích với dữ liệu cũ
  - **Lý do:** Nếu đây là khóa ngoại.

- **[M] Gốc:** “Bản chụp hủy và giá giải quyết thay đổi theo thời gian.”
  - **Đề xuất:** Việc lưu điều khoản hủy và thông tin giá tại thời điểm đặt phòng giúp xử lý các trường hợp chính sách hoặc giá thay đổi sau đó.
  - **Lý do:** Snapshot theo mục đích.

- **[M] Gốc:** “Thiếu snapshot hợp lệ chuyển sang xem xét thay vì tự suy diễn lịch sử”
  - **Đề xuất:** Khi không có dữ liệu điều khoản hợp lệ, hệ thống chuyển đơn sang xem xét thay vì tự suy đoán điều khoản trước đó.
  - **Lý do:** Cần xác nhận đúng đối tượng chuyển trạng thái.

- **[M] Gốc:** “Webhook event log khử trùng lặp bằng mã sự kiện nhà cung cấp.”
  - **Đề xuất:** Bảng nhật ký webhook sử dụng mã sự kiện của nhà cung cấp để phát hiện sự kiện trùng lặp.
  - **Lý do:** Không khẳng định exactly-once.


#### PDF 52 · Trang in 35

- **[M] Gốc:** “trường attempt count, next retry, lease và provider identifier”
  - **Đề xuất:** những trường lưu số lần thử, thời điểm thử lại, thời hạn quyền xử lý và mã định danh của nhà cung cấp
  - **Lý do:** Trong phụ lục giữ tên kỹ thuật đúng.

- **[M] Gốc:** “liệu đã quan sát được hiệu ứng từ xa hay chưa”
  - **Đề xuất:** liệu kết quả giao dịch tại nhà cung cấp đã được xác nhận hay chưa
  - **Lý do:** Đúng ý.


#### PDF 53 · Trang in 36

- **[M] Gốc:** “Payout items chỉ ra booking và số tiền đóng góp vào khoản chi trả”
  - **Đề xuất:** Bảng payout_items lưu các đơn đặt phòng được phân bổ và số tiền tương ứng trong khoản chi trả
  - **Lý do:** Giữ tên kỹ thuật.

- **[M] Gốc:** “không thể suy ra số tiền chỉ từ một cột transaction tùy chọn”
  - **Đề xuất:** không thể xác định số tiền chi trả chỉ dựa trên một trường tham chiếu giao dịch không bắt buộc
  - **Lý do:** Làm rõ.

- **[M] Gốc:** “provider payout id có vai trò khác trong vòng đời ngân hàng.”
  - **Đề xuất:** Mã chi trả của nhà cung cấp (provider payout ID) được dùng để theo dõi việc chi trả đến tài khoản ngân hàng, khác với mã chuyển tiền đến tài khoản kết nối.
  - **Lý do:** Cần giữ khác biệt.

- **[M] Gốc:** “Hội thoại có các message với thứ tự và định danh phía khách”
  - **Đề xuất:** Trong mỗi hội thoại, tin nhắn có số thứ tự và mã định danh do ứng dụng phía khách tạo
  - **Lý do:** Có thể gọi phía gửi để tránh nhầm khách đặt phòng.


#### PDF 54 · Trang in 37

- **[M] Gốc:** “Chỉ mục tăng hiệu quả truy vấn không tự bảo toàn quy tắc tiền hoặc tồn”
  - **Đề xuất:** Chỉ mục giúp nâng cao hiệu quả truy vấn nhưng không tự bảo đảm các ràng buộc tài chính hoặc về số lượng phòng
  - **Lý do:** Rõ.

- **[M] Gốc:** “Baseline SQL chỉ là điểm xuất phát, phải đọc cùng migration sau đó và mô hình của phiên bản đang triển khai.”
  - **Đề xuất:** Lược đồ SQL ban đầu cần được xem xét cùng các tệp cập nhật lược đồ (migration) và mô hình dữ liệu của phiên bản đang triển khai.
  - **Lý do:** Tách baseline SQL với baseline kiểm thử.

- **[M] Gốc:** “Chống nghĩa vụ/hiệu ứng bị”
  - **Đề xuất:** Ngăn tạo trùng nghĩa vụ hoàn tiền và liên kết trùng kết quả hoàn tiền tại nhà cung cấp
  - **Lý do:** Ô refunds. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Ghi nhóm có thể tìm lại”
  - **Đề xuất:** Có thể tra cứu lại nhóm bút toán theo khóa nhóm
  - **Lý do:** Ô ledger.


#### PDF 55 · Trang in 38

- **[M] Gốc:** “Đường xác thực lấy bearer token, xác minh JWT và giải quyết người dùng nội bộ.”
  - **Đề xuất:** Luồng xác thực nhận bearer token, xác minh JWT và xác định tài khoản người dùng tương ứng trong hệ thống.
  - **Lý do:** “Resolve user” không phải giải quyết.

- **[M] Gốc:** “kiểm tra tài nguyên thuộc khách sạn lấp khoảng trống giữa có quyền đọc payout và có quyền đọc payout cụ thể đó”
  - **Đề xuất:** Hệ thống không chỉ kiểm tra quyền đọc khoản chi trả mà còn kiểm tra khoản chi trả đó thuộc khách sạn mà người dùng được phép quản lý.
  - **Lý do:** Phân quyền theo tài nguyên.

- **[M] Gốc:** “tách nhận dạng bên ngoài khỏi quyết định quyền nội bộ”
  - **Đề xuất:** phân biệt xác thực qua nhà cung cấp định danh với kiểm tra quyền trong hệ thống
  - **Lý do:** Identity versus authorization.


#### PDF 56 · Trang in 39

- **[M] Gốc:** “lấy ứng viên từ snapshot và tính offer theo lô từ tồn đêm”
  - **Đề xuất:** lấy danh sách khách sạn ứng viên từ dữ liệu tổng hợp và xác định các lựa chọn phòng theo lô, dựa trên số phòng khả dụng từng đêm
  - **Lý do:** Search pipeline.

- **[M] Gốc:** “độ mạnh prior m”
  - **Đề xuất:** tham số trọng số của điểm trung bình tham chiếu m
  - **Lý do:** Định nghĩa cùng công thức; giữ m = 20.

- **[M] Gốc:** “mã khách sạn phá hòa ổn định”
  - **Đề xuất:** sử dụng mã khách sạn làm tiêu chí phụ để bảo đảm thứ tự ổn định khi các kết quả có cùng điểm
  - **Lý do:**  Tie-breaker.

- **[M] Gốc:** “hình chiếu đường phổ biến”
  - **Đề xuất:** sơ đồ các chuyển đổi trạng thái thường gặp
  - **Lý do:** Văn phong.

- **[M] Gốc:** “chỉ sau commit mới có kết quả hold để trả cho khách”
  - **Đề xuất:** chỉ sau khi giao dịch được ghi nhận thành công, hệ thống mới trả kết quả giữ phòng cho khách
  - **Lý do:** Không dịch commit là xác nhận của khách.


#### PDF 57 · Trang in 40

- **[M] Gốc:** “Bắt đầu giao dịch; tạo hold”
  - **Đề xuất:** Bắt đầu giao dịch và tạo bản ghi giữ phòng
  - **Lý do:** Nhãn hình.

- **[M] Gốc:** “Đúng một hàng hoặc lỗi”
  - **Đề xuất:** Cập nhật đúng một bản ghi; nếu không, trả lỗi
  - **Lý do:** Nhãn hình giữ invariant.

- **[M] Gốc:** “Trình tự tạo giữ phòng và quyết định phân bổ phòng”
  - **Đề xuất:** Trình tự giữ phòng và cập nhật số lượng phòng
  - **Lý do:** Nhãn hình.


#### PDF 58 · Trang in 41

- **[M] Gốc:** “Hình chiếu vòng đời booking phổ biến”
  - **Đề xuất:** Sơ đồ các trạng thái chính của đơn đặt phòng
  - **Lý do:** Không khẳng định sơ đồ đầy đủ.

- **[M] Gốc:** “Worker thực hiện hiệu ứng bên ngoài sau đó.”
  - **Đề xuất:** Sau đó, tiến trình xử lý nền thực hiện yêu cầu hoàn tiền tại nhà cung cấp.
  - **Lý do:** Tác động tài chính cụ thể.

- **[M] Gốc:** “Sự tách này rút thời gian khóa khỏi độ trễ mạng nhà cung cấp và tạo điểm phục hồi có thể tìm lại”
  - **Đề xuất:** Cách tách này giúp tránh duy trì khóa cơ sở dữ liệu trong thời gian chờ phản hồi của nhà cung cấp, đồng thời lưu trạng thái để tiếp tục xử lý sau sự cố.
  - **Lý do:** Rõ nguyên nhân.

- **[M] Gốc:** “không có nghĩa vụ hoàn mở cần chặn”
  - **Đề xuất:** không có nghĩa vụ hoàn tiền chưa hoàn tất thuộc diện phải chặn chi trả
  - **Lý do:** Không mở rộng quy tắc hơn nội dung.

- **[M] Gốc:** “Analytics hỗ trợ tìm kiếm phổ biến và thống kê nhưng không nên được coi là một dịch vụ Go đang hoạt động.”
  - **Đề xuất:** Mô-đun phân tích dữ liệu hiện được triển khai trong ứng dụng Node.js, hỗ trợ thống kê và tìm kiếm phổ biến.
  - **Lý do:** Nếu cần đối chiếu phương án Go, chuyển thành ghi chú phạm vi; không nhắc dịch vụ Go thiếu ngữ cảnh.


#### PDF 59 · Trang in 42

- **[M] Gốc:** “phiên bản đường ghi analytics”
  - **Đề xuất:** phiên bản cơ chế ghi dữ liệu phân tích
  - **Lý do:** Gắn với nguồn gốc dữ liệu thực nghiệm.

- **[M] Gốc:** “Khi reserve, triển khai khóa promotion rồi hàng usage của người dùng”
  - **Đề xuất:** Khi giữ lượt sử dụng ưu đãi (reserve), hệ thống khóa bản ghi khuyến mại, sau đó khóa bản ghi lượt sử dụng của người dùng
  - **Lý do:** Tên nghiệp vụ + thuật ngữ.

- **[M] Gốc:** “Sau đó tạo redemption liên kết booking.”
  - **Đề xuất:** Sau đó, hệ thống tạo bản ghi sử dụng ưu đãi (redemption) liên kết với đơn đặt phòng.
  - **Lý do:** Không dịch nhầm redemption thành đã sử dụng nếu trạng thái reserved.

- **[M] Gốc:** “Fingerprint đại diện điều kiện báo giá dùng để phát hiện thay đổi khi khách có gửi dấu đã chấp nhận.”
  - **Đề xuất:** Mã nhận diện báo giá (pricing fingerprint) được dùng để phát hiện thay đổi điều kiện báo giá khi khách gửi lại mã của báo giá đã chấp nhận.
  - **Lý do:** Không hàm ý có chữ ký số.


#### PDF 60 · Trang in 43

- **[M] Gốc:** “Kiểm reserved + redeemed”
  - **Đề xuất:** Kiểm tra tổng lượt đang giữ và đã sử dụng
  - **Lý do:** Giữ enum khi cần.

- **[M] Gốc:** “Từ sự kiện đã commit đến thông báo”
  - **Đề xuất:** Xử lý thông báo từ sự kiện đã được lưu trong giao dịch
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “phục hồi. Hình 4.15 phân biệt sự kiện, bản ghi người nhận, delivery và socket hint”
  - **Đề xuất:** phục hồi. Hình 4.15 phân biệt sự kiện nghiệp vụ, bản ghi thông báo của người nhận, lần gửi theo kênh và tín hiệu cập nhật qua Socket.IO
  - **Lý do:** Giữ tầng.

- **[M] Gốc:** “ý định chưa xử lý, gửi lại và thư chết”
  - **Đề xuất:** tác vụ chưa xử lý, số lần gửi lại và các tác vụ không thể gửi thành công (dead-letter jobs)
  - **Lý do:** Xác nhận định nghĩa metric/dead letter thực hiện.


#### PDF 61 · Trang in 44

- **[M] Gốc:** “Media, quyền thực thể và biến thể”
  - **Đề xuất:** Quản lý tệp đa phương tiện, quyền truy cập và phiên bản xử lý
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “Media lưu object ở MinIO/R2/S3-compatible qua adapter, còn image và image variant là dữ liệu SQL.”
  - **Đề xuất:** Mô-đun media lưu tệp trong dịch vụ lưu trữ đối tượng tương thích S3 (như MinIO hoặc R2) thông qua lớp tích hợp; thông tin ảnh và các phiên bản ảnh được lưu trong cơ sở dữ liệu SQL.
  - **Lý do:** Không khẳng định cả ba hệ thống cùng chạy.

- **[M] Gốc:** “ảnh onboarding và attachment”
  - **Đề xuất:** ảnh phục vụ quá trình đăng ký ban đầu và tệp đính kèm
  - **Lý do:** Nếu onboarding có nghĩa cụ thể hơn, chọn thuật ngữ đúng.

- **[M] Gốc:** “Đồng bộ object và SQL không có một giao dịch chung”
  - **Đề xuất:** Thao tác ghi tệp vào kho lưu trữ đối tượng và ghi dữ liệu vào SQL không thể thực hiện trong cùng một giao dịch MySQL
  - **Lý do:** Ranh giới.

- **[M] Gốc:** “không nên coi ghi log là miễn phí”
  - **Đề xuất:** việc ghi nhật ký phân tích vẫn tiêu thụ tài nguyên, dù dữ liệu đó không tham gia quyết định đặt phòng
  - **Lý do:** Thay khẩu ngữ.


#### PDF 62 · Trang in 45

- **[M] Gốc:** “Nếu dựng lại ảnh đồng thời đổi từ phát sự kiện sang ghi đồng bộ hoặc sang gom lô”
  - **Đề xuất:** Nếu xây dựng lại image triển khai đồng thời thay đổi cơ chế ghi từ phát sự kiện sang ghi đồng bộ hoặc ghi theo lô
  - **Lý do:** Ảnh ở đây là container image, không phải hình ảnh.

- **[M] Gốc:** “bộ đệm đang mất tiến triển”
  - **Đề xuất:** bộ đệm không còn xử lý hoặc chuyển tiếp dữ liệu đúng tiến độ
  - **Lý do:** Nói rõ.

- **[M] Gốc:** “API client định kiểu”
  - **Đề xuất:** lớp gọi API có kiểu dữ liệu xác định
  - **Lý do:** Typed API client.

- **[M] Gốc:** “Cơ chế làm mới định danh chỉ thử lại một lần để tránh vòng lặp.”
  - **Đề xuất:** Xóa câu này nếu câu trước đã mô tả đầy đủ việc làm mới token và gửi lại yêu cầu một lần.
  - **Lý do:** Lặp ý ngay sát nhau.

- **[M] Gốc:** “cờ stale của snapshot tổng quan”
  - **Đề xuất:** trường đánh dấu dữ liệu tổng quan đã cũ (stale)
  - **Lý do:** Không dùng “cờ” nếu không cần.


#### PDF 63 · Trang in 46

- **[M] Gốc:** “Quyền sở hữu trạng thái”
  - **Đề xuất:** Nguồn xác nhận trạng thái và trách nhiệm quản lý dữ liệu
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “Ưu đãi đang chọn”
  - **Đề xuất:** Lựa chọn phòng đang chọn
  - **Lý do:** Offer khác promotion/discount.

- **[M] Gốc:** “Kết quả đọc có thời”
  - **Đề xuất:** Dữ liệu tại thời điểm truy vấn
  - **Lý do:** Ô bảng. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Tách đã hủy với đã hoàn”
  - **Đề xuất:** Phân biệt trạng thái đã hủy đơn và đã hoàn tiền
  - **Lý do:** Ô bảng.

- **[M] Gốc:** “nếu mọi trường hợp đều hiện lỗi máy chủ”
  - **Đề xuất:** nếu giao diện hiển thị mọi trường hợp dưới dạng lỗi máy chủ
  - **Lý do:** Trang trọng.


#### PDF 64 · Trang in 47

- **[M] Gốc:** “phiên bản cài đặt được phân giải trong môi trường xây dựng”
  - **Đề xuất:** Phiên bản thư viện thực tế được sử dụng trong môi trường xây dựng
  - **Lý do:** Resolved dependencies.

- **[M] Gốc:** “loại kiểm thử, công cụ quản trị, seed, hạ tầng và tệp sinh”
  - **Đề xuất:** không bao gồm mã kiểm thử, công cụ quản trị, mã khởi tạo dữ liệu mẫu, cấu hình hạ tầng và các tệp được sinh tự động
  - **Lý do:** “Loại” = loại trừ.

- **[M] Gốc:** “178 lời khai báo phương thức HTTP”
  - **Đề xuất:** 178 khai báo phương thức HTTP
  - **Lý do:** M nhỏ nhưng cần sửa.

- **[M] Gốc:** “đếm điểm đăng ký”
  - **Đề xuất:** đếm các vị trí khai báo tuyến API
  - **Lý do:** Không đánh đồng mỗi tuyến với một chức năng.


#### PDF 65 · Trang in 48

- **[M] Gốc:** “Lệnh xây dựng khách tạo thư mục client/dist”
  - **Đề xuất:** Lệnh xây dựng ứng dụng dành cho khách tạo thư mục client/dist
  - **Lý do:** Chủ thể.

- **[M] Gốc:** “các ảnh riêng”
  - **Đề xuất:** các container image riêng biệt
  - **Lý do:** Xây dựng ảnh phần mềm.

- **[M] Gốc:** “Nút tạo hiệu ứng tài chính yêu cầu quyền phù hợp”
  - **Đề xuất:** Các thao tác làm phát sinh giao dịch tài chính chỉ được phép thực hiện khi người dùng có quyền tương ứng
  - **Lý do:** Phải máy chủ kiểm tra, không chỉ ẩn nút.

- **[M] Gốc:** “trước khi xem đề nghị phù hợp”
  - **Đề xuất:** trước khi xem các lựa chọn phòng phù hợp
  - **Lý do:** Nhãn.


#### PDF 66 · Trang in 49

- **[M] Gốc:** “giữ trong cùng phiên điều hướng trước khi tạo hold”
  - **Đề xuất:** được duy trì khi người dùng điều hướng trong cùng phiên trước khi tạo yêu cầu giữ phòng
  - **Lý do:** Không dịch hold mọi lúc thành request nếu đối tượng đã tạo.


#### PDF 67 · Trang in 50

- **[M] Gốc:** “Trang checkout hiển thị thông tin liên hệ, báo giá và chính sách từ hold đã tạo.”
  - **Đề xuất:** Trang xác nhận đặt phòng (checkout) hiển thị thông tin liên hệ, giá và các điều khoản dựa trên bản ghi giữ phòng đã tạo.
  - **Lý do:** Checkout theo ngữ cảnh.


#### PDF 68 · Trang in 51

- **[M] Gốc:** “Ví dụ đơn không hoàn tiền cho thấy số hoàn bằng không”
  - **Đề xuất:** Ví dụ về đơn đặt phòng không được hoàn tiền cho thấy số tiền hoàn trả bằng 0
  - **Lý do:** Tránh rút gọn khó hiểu.

- **[M] Gốc:** “Quản trị cơ sở chọn loại phòng và khoảng ngày để đọc lịch”
  - **Đề xuất:** Quản trị viên cơ sở chọn loại phòng và khoảng thời gian để xem lịch quản lý phòng
  - **Lý do:** Chủ thể.


#### PDF 69 · Trang in 52

- **[M] Gốc:** “Tra cứu khoản chi trả chủ cơ sở”
  - **Đề xuất:** Tra cứu các khoản chi trả cho chủ cơ sở
  - **Lý do:** Câu chú thích.

- **[M] Gốc:** “kết quả lập chi trả được kiểm chứng riêng bằng ca tích hợp TC-19 và TC-20”
  - **Đề xuất:** chức năng lập khoản chi trả được kiểm chứng riêng qua các ca kiểm thử tích hợp TC-19 và TC-20
  - **Lý do:** Không nói ảnh chứng minh.


#### PDF 70 · Trang in 53

- **[M] Gốc:** “tách với ngữ cảnh một khách sạn của quản trị cơ sở”
  - **Đề xuất:** khác với ứng dụng quản trị cơ sở, vốn giới hạn phạm vi truy cập theo từng khách sạn
  - **Lý do:** Câu rõ.

- **[M] Gốc:** “khởi tạo lược đồ từ model rồi đóng container khi hoàn tất”
  - **Đề xuất:** khởi tạo lược đồ cơ sở dữ liệu từ các mô hình ORM, sau đó dừng container khi quá trình kiểm thử hoàn tất
  - **Lý do:** Giữ giới hạn không test migration.

- **[m] Gốc:** “15/12/2026. [27], [28].”
  - **Đề xuất:** 15/12/2026 [27], [28].
  - **Lý do:** Dấu câu và citation.


#### PDF 71 · Trang in 54

- **[M] Gốc:** “14 suite, không có ca lỗi”
  - **Đề xuất:** 14 bộ kiểm thử, không có ca thất bại
  - **Lý do:** Không dịch suite là ca; test suite.

- **[M] Gốc:** “Hai mươi ca dưới đây được chọn từ các assertion đạt trong lần chạy tích hợp ngày 15/12/2026.”
  - **Đề xuất:** Hai mươi tình huống dưới đây được chọn từ các phép kiểm tra đạt yêu cầu trong lần kiểm thử tích hợp ngày 15/12/2026.
  - **Lý do:** Không gọi assertion = ca test nếu không cùng cấp.

- **[M] Gốc:** “Kỹ thuật gồm phân vùng tương đương, giá trị biên, chuyển trạng thái, chạy đồng thời và tiêm lỗi”
  - **Đề xuất:** Các kỹ thuật kiểm thử bao gồm phân vùng tương đương, phân tích giá trị biên, kiểm thử chuyển trạng thái, kiểm thử đồng thời và chủ động đưa lỗi vào quá trình xử lý (fault injection).
  - **Lý do:** Thuật ngữ.

- **[M] Gốc:** “Chỉ một hold được”
  - **Đề xuất:** Chỉ một yêu cầu giữ phòng được chấp nhận
  - **Lý do:** TC-01. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Loại đề nghị thiếu đêm”
  - **Đề xuất:** Loại lựa chọn phòng không khả dụng trong toàn bộ kỳ lưu trú
  - **Lý do:** TC-04.


#### PDF 72 · Trang in 55

- **[M] Gốc:** “Đảo đúng phí gốc”
  - **Đề xuất:** Ghi nhận bút toán đảo phần phí dựa trên phí của giao dịch gốc
  - **Lý do:** TC-11.

- **[M] Gốc:** “Nhận lại ca lỗi; bỏ qua”
  - **Đề xuất:** Tiếp nhận lại sự kiện xử lý thất bại; không xử lý lại sự kiện đã hoàn tất
  - **Lý do:** TC-15. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[C] Gốc:** “phần tích hợp đang bị vô hiệu hóa (comment out)”
  - **Đề xuất:** Kiểm thử tích hợp hiện chưa được bật trong cấu hình CI.
  - **Lý do:** Giữ hạn chế. Không tự biến thành đã được tích hợp CI.

- **[M] Gốc:** “cho phép nợ kích thước đã ghi nền”
  - **Đề xuất:** cho phép các vi phạm giới hạn kích thước tệp đã được ghi nhận trong danh sách ngoại lệ cơ sở
  - **Lý do:** Kiểm tra architecture baseline.

- **[C] Gốc:** “điều kiện giảm tổng chỉ xét booked, chưa xét tổng booked cộng held”
  - **Đề xuất:** điều kiện giảm tổng số phòng phân bổ chỉ xét số phòng đã đặt, chưa xét tổng số phòng đã đặt và đang giữ.
  - **Lý do:** Hạn chế quan trọng, lặp tại 37/90/92 nhưng giữ nhất quán.


#### PDF 73 · Trang in 56

- **[M] Gốc:** “đưa ra một nhãn đạt cho toàn hệ thống”
  - **Đề xuất:** khẳng định toàn bộ hệ thống đạt mọi yêu cầu chất lượng
  - **Lý do:** Tránh từ “nhãn đạt”.

- **[M] Gốc:** “Cloudflare Tunnel cung cấp đường vào ứng dụng, còn đối tượng ảnh dùng R2.”
  - **Đề xuất:** Cloudflare Tunnel cung cấp kết nối từ bên ngoài đến ứng dụng; Cloudflare R2 được dùng để lưu trữ các đối tượng hình ảnh.
  - **Lý do:** Kiểm tra đúng môi trường và cấu hình.

- **[M] Gốc:** “dựng và xuất bản ảnh; bước cập nhật thẻ ảnh thay đổi manifest”
  - **Đề xuất:** dựng và xuất bản container image; sau đó cập nhật thẻ phiên bản image trong tệp khai báo triển khai (manifest)
  - **Lý do:** Phân biệt ảnh giao diện.

- **[C] Gốc:** “trạng thái vận hành của cụm sản xuất nằm ngoài lần kiểm tra này”
  - **Đề xuất:** Việc xác minh trực tiếp tình trạng vận hành của cụm sản xuất không thuộc phạm vi lần kiểm thử này.
  - **Lý do:** Phải giữ giới hạn khi viết lại.


#### PDF 74 · Trang in 57

- **[M] Gốc:** “Cloudflare/tunnel và dịch vụ ứng dụng”
  - **Đề xuất:** Cloudflare Tunnel và các dịch vụ ứng dụng
  - **Lý do:** Tên sản phẩm, tránh slash thừa.

- **[M] Gốc:** “thời gian dừng ân hạn và pre-stop”
  - **Đề xuất:** khoảng thời gian cho phép dừng tiến trình (termination grace period) và hook preStop
  - **Lý do:** Không dịch grace kiểu pháp lý.

- **[M] Gốc:** “Liveness phản ánh cần khởi động lại tiến trình, còn readiness quyết định có nhận lưu lượng”
  - **Đề xuất:** Liveness probe kiểm tra trạng thái hoạt động để xác định khi nào cần khởi động lại container; readiness probe kiểm tra khả năng tiếp nhận lưu lượng
  - **Lý do:** Container thay cho tiến trình nếu nói Kubernetes.

- **[M] Gốc:** “Chiến lược rollout giữ số không sẵn sàng bằng không”
  - **Đề xuất:** Cấu hình cập nhật cuốn chiếu đặt số pod tối đa không sẵn sàng (maxUnavailable) bằng 0
  - **Lý do:** Kiểm tra đúng tham số.

- **[M] Gốc:** “nghĩa vụ tài chính đang treo”
  - **Đề xuất:** nghĩa vụ tài chính chưa được xử lý hoàn tất
  - **Lý do:** Trang trọng.


#### PDF 75 · Trang in 58

- **[M] Gốc:** “số chờ pool”
  - **Đề xuất:** thời gian hoặc số yêu cầu chờ lấy kết nối từ pool
  - **Lý do:** Chọn theo metric thực tế; hai đại lượng khác nhau.

- **[M] Gốc:** “Nhật ký giải thích từng ca, còn chuỗi chỉ số giải thích cửa sổ tải.”
  - **Đề xuất:** Nhật ký hỗ trợ truy vết từng trường hợp cụ thể, trong khi chuỗi số liệu theo thời gian hỗ trợ phân tích diễn biến trong khoảng thời gian kiểm thử tải.
  - **Lý do:** Không dùng giải thích chung chung.


### Chương 5 — Các giải pháp và đóng góp nổi bật (65 mục)


#### PDF 76 · Trang in 59

- **[M] Gốc:** “phân bổ tồn khi cạnh tranh”
  - **Đề xuất:** phân bổ số lượng phòng khi xử lý nhiều yêu cầu đồng thời
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “tổng phân bổ, đã đặt và đang giữ”
  - **Đề xuất:** tổng số phòng được phân bổ, số phòng đã đặt và số phòng đang giữ
  - **Lý do:** Định nghĩa T, B, H.

- **[m] Gốc:** “như sau::”
  - **Đề xuất:** như sau:
  - **Lý do:** Dấu hai chấm lặp.

- **[M] Gốc:** “Kiểm tra ở JavaScript trước thao tác ghi không ngăn được lịch xen kẽ đó.”
  - **Đề xuất:** Việc kiểm tra điều kiện trong JavaScript trước khi cập nhật cơ sở dữ liệu không ngăn được trường hợp các thao tác của hai yêu cầu xen kẽ như trên.
  - **Lý do:** Race.

- **[M] Gốc:** “Lịch xen kẽ minh họa kiểm tra ngoài thao tác ghi”
  - **Đề xuất:** Trình tự thực thi xen kẽ khi kiểm tra số lượng trước thao tác cập nhật
  - **Lý do:** Tiêu đề bảng.


#### PDF 77 · Trang in 60

- **[M] Gốc:** “Kho truy vấn kiểm tra số lượng q là số nguyên dương và đặt điều kiện còn phòng ngay trong câu cập nhật.”
  - **Đề xuất:** Lớp truy cập dữ liệu kiểm tra q là số nguyên dương và đưa điều kiện đủ số lượng phòng vào câu lệnh UPDATE.
  - **Lý do:** Rõ thuật toán.

- **[M] Gốc:** “trường hợp không đạt trở thành lỗi tồn và phản hồi xung đột”
  - **Đề xuất:** nếu không cập nhật được đúng một bản ghi, hệ thống trả lỗi không đủ điều kiện phân bổ và phản hồi xung đột
  - **Lý do:** Không chỉ là hết phòng nếu bản ghi thiếu hoặc đóng bán.

- **[M] Gốc:** “duyệt ngày không gồm checkout”
  - **Đề xuất:** xử lý các ngày từ ngày nhận phòng đến trước ngày trả phòng
  - **Lý do:** Checkout ở đây là check-out lưu trú, khác trang checkout.

- **[M] Gốc:** “Giải phóng có điều kiện H ≥ q để tránh giảm âm.”
  - **Đề xuất:** Thao tác giải phóng chỉ được thực hiện khi H ≥ q, nhằm tránh làm số phòng đang giữ trở thành số âm.
  - **Lý do:** Cụ thể.

- **[M] Gốc:** “Đạt/tổng”
  - **Đề xuất:** Số kiểm tra đạt/tổng số kiểm tra
  - **Lý do:** Caption cột bảng 5.2.


#### PDF 78 · Trang in 61

- **[M] Gốc:** “Hai tình huống phòng cuối và tồn hữu hạn quan sát đúng số giữ được chấp nhận theo sức chứa”
  - **Đề xuất:** Trong hai tình huống tranh chấp phòng cuối và số lượng phòng hữu hạn, số yêu cầu giữ phòng thành công phù hợp với số phòng được phân bổ
  - **Lý do:** Đúng kết quả.

- **[M] Gốc:** “Ca expiry quan sát giải phóng của worker.”
  - **Đề xuất:** Trong ca kiểm thử hết hạn, tiến trình nền đã giải phóng số phòng được giữ tạm thời.
  - **Lý do:** Rõ.

- **[M] Gốc:** “Bốn phản hồi replay trong ca cancellation retry có ý nghĩa khác bốn phản hồi in progress ở ca duplicate booking”
  - **Đề xuất:** Bốn phản hồi trả lại kết quả đã lưu trong ca thử lại yêu cầu hủy khác với bốn phản hồi báo đang xử lý trong ca gửi trùng yêu cầu đặt phòng.
  - **Lý do:** Giữ số 4.

- **[M] Gốc:** “Gắn điều kiện với hiệu”
  - **Đề xuất:** Kiểm tra điều kiện và cập nhật số lượng trong cùng câu lệnh
  - **Lý do:** Ô UPDATE. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “một câu kiểm tra mang tên no oversell không trở thành chứng minh theo thời gian nếu chỉ truy vấn ảnh chụp cuối”
  - **Đề xuất:** Phép kiểm tra no oversell chỉ xác nhận trạng thái cuối nếu được thực hiện sau khi toàn bộ yêu cầu kết thúc; nó không chứng minh ràng buộc được duy trì ở mọi thời điểm.
  - **Lý do:** Giữ phân biệt postcondition và invariant.


#### PDF 79 · Trang in 62

- **[M] Gốc:** “retry ở cấp nghiệp vụ”
  - **Đề xuất:** thực hiện lại yêu cầu ở cấp nghiệp vụ
  - **Lý do:** Đoạn nối tiếp từ trang trước.

- **[M] Gốc:** “Webhook trùng và nhận xử lý sự kiện”
  - **Đề xuất:** Xử lý webhook trùng lặp và quyền tiếp nhận sự kiện
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “processed trả xác nhận trùng; processing còn trong khoảng năm phút trả busy; trường hợp còn lại được nhận lại”
  - **Đề xuất:** nếu sự kiện ở trạng thái processed, hệ thống xác nhận sự kiện đã hoàn tất; nếu đang processing trong thời hạn năm phút, hệ thống báo đang xử lý; các trường hợp còn lại có thể được tiếp nhận lại.
  - **Lý do:** Giữ chính xác enum/nhánh.

- **[M] Gốc:** “Nghĩa vụ, khóa thuê và đối soát”
  - **Đề xuất:** Lưu trữ nghĩa vụ hoàn tiền, quyền xử lý có thời hạn và đối soát
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “tìm theo metadata trước khi tạo mới”
  - **Đề xuất:** tìm giao dịch hoàn tiền tương ứng theo siêu dữ liệu trước khi gửi yêu cầu tạo mới
  - **Lý do:** Không coi metadata đảm bảo duy nhất.

- **[M] Gốc:** “ngưỡng phát lại an toàn là hai mươi ba giờ”
  - **Đề xuất:** khoảng thời gian cho phép gửi lại yêu cầu với cùng khóa lũy đẳng được giới hạn ở 23 giờ
  - **Lý do:** Ngưỡng nội bộ trong báo cáo, không khẳng định mọi Stripe API.

- **[M] Gốc:** “needs attention giữ nghĩa vụ để xử lý”
  - **Đề xuất:** hệ thống chuyển sang trạng thái needs_attention và tiếp tục lưu nghĩa vụ để xem xét thủ công
  - **Lý do:** Không làm mất nghĩa vụ.


#### PDF 80 · Trang in 63

- **[M] Gốc:** “Nhận xử lý có khóa thuê”
  - **Đề xuất:** Tiếp nhận xử lý với quyền có thời hạn
  - **Lý do:** Nhãn hình 5.1.

- **[M] Gốc:** “Tìm cùng hiệu ứng nhà cung cấp”
  - **Đề xuất:** Tìm giao dịch hoàn tiền tương ứng tại nhà cung cấp
  - **Lý do:** Nhãn.

- **[M] Gốc:** “Hoàn tiền khi nhà cung cấp nhận nhưng mất phản hồi”
  - **Đề xuất:** Quy trình phục hồi khi yêu cầu hoàn tiền đã được nhà cung cấp tiếp nhận nhưng phản hồi bị mất
  - **Lý do:** Chú thích.


#### PDF 81 · Trang in 64

- **[M] Gốc:** “Nếu provider đã thành công nhưng ghi sổ lỗi, lần chạy sau đối soát cùng đối tượng”
  - **Đề xuất:** Nếu nhà cung cấp đã thực hiện hoàn tiền thành công nhưng việc ghi sổ nội bộ thất bại, lần xử lý tiếp theo sẽ đối soát lại cùng giao dịch hoàn tiền.
  - **Lý do:** Không coi lỗi local là lỗi Stripe.

- **[M] Gốc:** “Đọc có khóa sau khi nhận mutex số dư lấy trạng thái hiện tại”
  - **Đề xuất:** Sau khi lấy khóa bảo vệ số dư, hệ thống đọc bản ghi có khóa để lấy trạng thái hiện tại
  - **Lý do:** Phân biệt mutex và SQL locking nếu cần.

- **[M] Gốc:** “Lần nền hoàn tiền cơ sở là một booking trả trước được hủy qua API và xử lý bởi worker riêng với provider mô phỏng.”
  - **Đề xuất:** Trong thí nghiệm hoàn tiền cơ sở, một đơn đặt phòng trả trước được hủy qua API và xử lý bởi tiến trình nền riêng, với nhà cung cấp dịch vụ thanh toán được mô phỏng.
  - **Lý do:** Baseline case.

- **[M] Gốc:** “Verdict tách performance/correctness đạt với environment/evidence chưa kết luận do không có thu thập môi trường/telemetry tương ứng.”
  - **Đề xuất:** Kết quả đánh giá cho thấy hiệu năng và tính đúng đắn đạt tiêu chí, trong khi môi trường và mức đầy đủ của bằng chứng chưa thể kết luận do thiếu dữ liệu thu thập tương ứng.
  - **Lý do:** Giữ bốn chiều verdict.


#### PDF 82 · Trang in 65

- **[M] Gốc:** “Bảng 5.4 giữ các ca bổ sung thành từng lần riêng.”
  - **Đề xuất:** Bảng 5.4 trình bày riêng kết quả của từng ca thực nghiệm bổ sung.
  - **Lý do:** Tự nhiên.

- **[M] Gốc:** “Ca không hoàn không có refund row hoặc provider effect”
  - **Đề xuất:** Trong ca không phát sinh hoàn tiền, không có bản ghi hoàn tiền hoặc giao dịch hoàn tiền tại nhà cung cấp mô phỏng
  - **Lý do:** Quan sát mô phỏng.

- **[M] Gốc:** “Đây là bằng chứng simulator trong fixture nhỏ, không chứng nhận hành vi mọi nhà cung cấp hoặc xử lý hàng loạt.”
  - **Đề xuất:** Đây là kết quả kiểm chứng bằng bộ mô phỏng với dữ liệu kiểm thử quy mô nhỏ; kết quả không đủ để khẳng định hành vi của mọi nhà cung cấp hoặc khả năng xử lý hàng loạt.
  - **Lý do:** Giữ giới hạn.

- **[M] Gốc:** “Hoàn tiền và chi trả cùng sử dụng tiền liên quan khách sạn.”
  - **Đề xuất:** Hoàn tiền và chi trả cho chủ cơ sở có thể sử dụng cùng nguồn tiền thuộc nghĩa vụ tài chính của một khách sạn.
  - **Lý do:** Không nhập nhằng số dư Stripe/sổ cái.

- **[M] Gốc:** “nghĩa vụ hoàn mở”
  - **Đề xuất:** nghĩa vụ hoàn tiền chưa hoàn tất hoặc chưa được giải quyết
  - **Lý do:** Phân biệt trạng thái thuộc quy tắc chặn.


#### PDF 83 · Trang in 66

- **[M] Gốc:** “Nhận xử lý; khóa tiền”
  - **Đề xuất:** Tiếp nhận khoản chi trả và khóa số dư
  - **Lý do:** Xác nhận phạm vi khóa thực tế.

- **[M] Gốc:** “Chuyển với khóa ổn định”
  - **Đề xuất:** Gửi yêu cầu chuyển tiền bằng cùng khóa lũy đẳng
  - **Lý do:** Nhãn hình.


#### PDF 84 · Trang in 67

- **[M] Gốc:** “khóa nhóm theo sự kiện nghiệp vụ và khóa lũy đẳng từng dòng”
  - **Đề xuất:** khóa nhóm theo từng sự kiện nghiệp vụ và khóa lũy đẳng cho từng bút toán
  - **Lý do:** Đối tượng rõ.

- **[M] Gốc:** “Nhóm hoàn đảo phần phí và nghĩa vụ tương ứng; nhóm chi trả giảm phải trả và giảm tiền.”
  - **Đề xuất:** Nhóm bút toán hoàn tiền đảo phần phí và nghĩa vụ phải trả tương ứng; nhóm bút toán chi trả làm giảm khoản phải trả và số tiền của nền tảng.
  - **Lý do:** Giữ bản chất Nợ/Có.

- **[M] Gốc:** “phần đảo dựa trên phí gốc”
  - **Đề xuất:** phần phí cần đảo được tính dựa trên phí của giao dịch gốc
  - **Lý do:** Định nghĩa công thức.

- **[M] Gốc:** “một hoàn tiền đến muộn có thể tạo nghĩa vụ âm đối với chủ cơ sở”
  - **Đề xuất:** một khoản hoàn tiền phát sinh sau khi chi trả có thể làm số dư phải trả cho chủ cơ sở trở thành số âm
  - **Lý do:** Tránh “nghĩa vụ âm”; xác nhận ý nghĩa kế toán.

- **[M] Gốc:** “một hiệu ứng nhà cung cấp khớp với một nhóm bút toán chi trả cân bằng”
  - **Đề xuất:** một giao dịch chuyển tiền tại nhà cung cấp mô phỏng tương ứng với một nhóm bút toán chi trả cân bằng
  - **Lý do:** Tên sự kiện.


#### PDF 85 · Trang in 68

- **[M] Gốc:** “các ca mất phản hồi chuyển tiền, lập chồng nhau, tranh chấp hoàn/chi và stale processing”
  - **Đề xuất:** các tình huống mất phản hồi của yêu cầu chuyển tiền, lập khoản chi trả trùng lặp, xử lý hoàn tiền đồng thời với chi trả và trạng thái xử lý quá hạn
  - **Lý do:** Cụ thể.

- **[M] Gốc:** “RQ3 xem cách CPU, replica, pool và MySQL ảnh hưởng tải duyệt phòng.”
  - **Đề xuất:** RQ3 đánh giá ảnh hưởng của tài nguyên CPU, số bản sao API, nhóm kết nối và tài nguyên MySQL đến hiệu năng của các yêu cầu tìm kiếm và xem thông tin phòng.
  - **Lý do:** Tránh “tải duyệt phòng”.

- **[M] Gốc:** “Khối cục bộ lịch sử”
  - **Đề xuất:** Nhóm thí nghiệm cục bộ đã được thực hiện trước đó
  - **Lý do:** Historical local.

- **[M] Gốc:** “cache ấm”
  - **Đề xuất:** bộ nhớ đệm đã được làm nóng trước khi đo
  - **Lý do:** Không khẳng định cache nếu chưa đo; source ghi ấm.

- **[M] Gốc:** “605.520 hàng tồn”
  - **Đề xuất:** 605.520 bản ghi số lượng phòng theo ngày
  - **Lý do:** Không hiểu là 605.520 phòng.

- **[M] Gốc:** “mix dự kiến là 30/25/20/20/5”
  - **Đề xuất:** tỷ lệ phân bổ yêu cầu mục tiêu cho năm loại API là 30%/25%/20%/20%/5% (theo thứ tự trong Bảng 5.6)
  - **Lý do:** Xác nhận đúng thứ tự; không tự đổi số.


#### PDF 86 · Trang in 69

- **[M] Gốc:** “Baseline đọc cục bộ lịch sử, độ trễ ms”
  - **Đề xuất:** Kết quả kiểm thử tải đọc cơ sở trong môi trường cục bộ (đã lưu), độ trễ (ms)
  - **Lý do:** Tên bảng.

- **[M] Gốc:** “Tốc độ duy trì cục bộ và ý nghĩa cận dưới”
  - **Đề xuất:** Mức tải duy trì trong môi trường cục bộ và phạm vi kết luận
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “phía trên, kết quả chỉ là cận dưới trong điều kiện đó”
  - **Đề xuất:** ở mức tải cao hơn, kết quả chỉ xác nhận hệ thống duy trì được ít nhất 30 yêu cầu/giây trong điều kiện thực nghiệm đã nêu
  - **Lý do:** Giữ cận dưới, không biến thành công suất tối đa.

- **[M] Gốc:** “Đề nghị/s”
  - **Đề xuất:** Mức tải / Tốc độ mục tiêu (yêu cầu/s) / Tốc độ thực tế (yêu cầu/s) / Lượt lặp bị bỏ
  - **Lý do:** Đồng bộ nhãn đồ thị, xác nhận metric achieved. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)


#### PDF 87 · Trang in 70

- **[M] Gốc:** “Hình 5.5 giữ từng lần lặp ở điểm ba mươi thay vì lấy lần tốt nhất.”
  - **Đề xuất:** Hình 5.5 trình bày các lần lặp ở mức 30 yêu cầu/giây thay vì chỉ chọn lần có kết quả tốt nhất.
  - **Lý do:** Nêu đơn vị.

- **[M] Gốc:** “Phân vị search gần như phẳng”
  - **Đề xuất:** Độ trễ p95 của API tìm kiếm gần như không thay đổi
  - **Lý do:** Nếu chỉ p95 được thể hiện; không nói chung mọi phân vị.

- **[M] Gốc:** “Pool tổng”
  - **Đề xuất:** Tổng số kết nối tối đa
  - **Lý do:** Ô bảng 5.8; 10/10/20/40, cấu hình, không phải kết nối thực tế.

- **[C] Gốc:** “Dữ liệu lưu trữ thô của P2 không có trong bản cục bộ được kiểm tra.”
  - **Đề xuất:** Dữ liệu thực nghiệm gốc của P2 không có trong bản sao được sử dụng để lập báo cáo, nên các kết quả VM chỉ được thảo luận dựa trên báo cáo lịch sử.
  - **Lý do:** Không khôi phục thông lượng từ trí nhớ.

- **[M] Gốc:** “bão retry thông báo, ảnh dựng lại khác đường ghi analytics”
  - **Đề xuất:** số lần thử gửi thông báo tăng đột biến, image xây dựng lại có cơ chế ghi dữ liệu phân tích khác
  - **Lý do:** Không thêm nguyên nhân đã xác nhận.

- **[M] Gốc:** “một lần gắn nhãn A bị Argo đưa về dạng khác”
  - **Đề xuất:** một lần thử được gắn nhãn A nhưng Argo CD đã đồng bộ cấu hình sang trạng thái khác
  - **Lý do:** Xác nhận config thực tế nếu sửa sâu hơn.


#### PDF 88 · Trang in 71

- **[M] Gốc:** “Dấu performance và environment được giữ riêng”
  - **Đề xuất:** Kết quả đánh giá hiệu năng và môi trường được trình bày riêng
  - **Lý do:** Không dùng “dấu”.

- **[M] Gốc:** “ba cửa sổ sạch sáu mươi giây”
  - **Đề xuất:** ba khoảng thời gian liên tiếp, mỗi khoảng 60 giây và đáp ứng tiêu chí phục hồi
  - **Lý do:** Thông số.

- **[M] Gốc:** “Không gọi thời gian đạt tiêu chí là toàn bộ thời gian người dùng mất dịch vụ.”
  - **Đề xuất:** Thời gian đạt tiêu chí xác nhận phục hồi không đồng nhất với thời gian dịch vụ không khả dụng đối với người dùng.
  - **Lý do:** Phân biệt downtime/recovery confirmation.

- **[M] Gốc:** “để biểu đồ trông đẹp”
  - **Đề xuất:** để kết quả biểu đồ thuận lợi hơn
  - **Lý do:** Trang trọng; tốt hơn: vì cửa sổ có lỗi.


#### PDF 89 · Trang in 72

- **[M] Gốc:** “Đe dọa tính hợp lệ và khả năng tái lập”
  - **Đề xuất:** Các yếu tố ảnh hưởng đến tính hợp lệ và khả năng tái lập
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “Cây mã lịch sử bẩn”
  - **Đề xuất:** Mã nguồn tại thời điểm thực nghiệm có thay đổi chưa commit
  - **Lý do:** Git dirty state.

- **[M] Gốc:** “Ảnh khác mã hiện tại”
  - **Đề xuất:** Image triển khai khác phiên bản mã nguồn hiện tại
  - **Lý do:** Không dùng “ảnh”.

- **[M] Gốc:** “Thiếu raw VM”
  - **Đề xuất:** Thiếu dữ liệu thực nghiệm gốc từ VM / Không công bố biểu đồ năng lực VM như kết quả đã được xác minh
  - **Lý do:** Ô bảng. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)


### Chương 6 — Kết luận và hướng phát triển (23 mục)


#### PDF 90 · Trang in 73

- **[M] Gốc:** “ba kênh người dùng và backend đơn khối mô-đun”
  - **Đề xuất:** ba ứng dụng phục vụ các nhóm người dùng và hệ thống phía máy chủ theo kiến trúc nguyên khối mô-đun
  - **Lý do:** Abstract/Chương 6 đồng nhất.

- **[M] Gốc:** “hủy theo điều khoản chụp lại, nghĩa vụ hoàn tiền và chi trả chủ cơ sở”
  - **Đề xuất:** hủy đơn theo điều khoản đã lưu tại thời điểm đặt phòng, quản lý nghĩa vụ hoàn tiền và chi trả cho chủ cơ sở
  - **Lý do:** Động từ.

- **[M] Gốc:** “lập chi trả lũy đẳng”
  - **Đề xuất:** lập khoản chi trả theo cơ chế lũy đẳng
  - **Lý do:** Tránh định ngữ gượng.

- **[M] Gốc:** “Kết luận hỗ trợ được”
  - **Đề xuất:** Kết luận trong phạm vi bằng chứng
  - **Lý do:** Tên cột.

- **[C] Gốc:** “Không bao phủ mọi đường”
  - **Đề xuất:** Chưa bao phủ mọi luồng cập nhật; chức năng giảm tổng số phòng phân bổ chưa kiểm tra số phòng đang giữ.
  - **Lý do:** Phải giữ. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “duy trì ý định khi phản hồi từ xa chưa xác định”
  - **Đề xuất:** lưu giữ nghĩa vụ và mã định danh thao tác khi chưa xác định được kết quả tại nhà cung cấp
  - **Lý do:** Văn phong có chủ thể.


#### PDF 91 · Trang in 74

- **[M] Gốc:** “tốc độ đề nghị, tốc độ đạt, lỗi, lượt bỏ”
  - **Đề xuất:** tốc độ gửi yêu cầu mục tiêu, tốc độ thực tế, lỗi và số lượt lặp bị bỏ
  - **Lý do:** Đồng bộ Chương 5.

- **[M] Gốc:** “không bảo đảm đúng một lần vô điều kiện”
  - **Đề xuất:** không bảo đảm mọi thao tác được thực hiện đúng một lần (exactly-once) trong mọi tình huống
  - **Lý do:** Giữ giới hạn.

- **[M] Gốc:** “trạng thái chưa biết cần được mô hình hóa và quan sát”
  - **Đề xuất:** cần biểu diễn và theo dõi rõ ràng trạng thái chưa xác định kết quả
  - **Lý do:** Nêu ý.

- **[m] Gốc:** “riêng. [6], [7].”
  - **Đề xuất:** riêng [6], [7].
  - **Lý do:** Trích dẫn.

- **[M] Gốc:** “Chụp điều khoản; báo giá hủy”
  - **Đề xuất:** Lưu điều khoản khi đặt phòng; tính số tiền khi hủy và theo dõi hoàn tiền
  - **Lý do:** Ô bảng. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “MySQL thật làm lộ tranh chấp và thứ tự khóa”
  - **Đề xuất:** kiểm thử tích hợp trên MySQL giúp phát hiện các tình huống cạnh tranh và vấn đề liên quan đến thứ tự lấy khóa
  - **Lý do:** Trang trọng.


#### PDF 92 · Trang in 75

- **[M] Gốc:** “heuristic xác định”
  - **Đề xuất:** quy tắc xếp hạng mang tính heuristic và cho kết quả xác định với cùng dữ liệu đầu vào
  - **Lý do:** Tránh hiểu “heuristic” là kết quả đã xác thực.

- **[M] Gốc:** “miền lỗi một nút”
  - **Đề xuất:** phạm vi ảnh hưởng của sự cố tại một nút
  - **Lý do:** Giữ “miền lỗi” nếu đã định nghĩa.

- **[M] Gốc:** “các bộ đơn vị không thay thế đánh giá tác vụ, thiết bị di động và khả năng tiếp cận”
  - **Đề xuất:** kiểm thử đơn vị không thay thế đánh giá khả năng sử dụng theo tác vụ, trên thiết bị di động và khả năng tiếp cận
  - **Lý do:** Accessibility.

- **[C] Gốc:** “Quản trị giảm tồn cần thống nhất kiểm tra với tổng phân bổ”
  - **Đề xuất:** Chức năng quản trị giảm số phòng phân bổ cần kiểm tra cả số phòng đã đặt và số phòng đang giữ trước khi khẳng định toàn hệ thống không vượt số phòng cho phép.
  - **Lý do:** Giữ giới hạn.

- **[M] Gốc:** “Raw P2 không có tại bản làm việc”
  - **Đề xuất:** Dữ liệu thực nghiệm gốc của P2 không có trong bản sao đang được sử dụng
  - **Lý do:** Không dùng raw.

- **[M] Gốc:** “Bộ tích hợp khởi tạo lược đồ từ model; việc nâng cấp từ cơ sở dữ liệu cũ cần kiểm tra migration riêng.”
  - **Đề xuất:** Bộ kiểm thử tích hợp khởi tạo lược đồ từ mô hình ORM. Do đó cần kiểm thử riêng quá trình cập nhật lược đồ và nâng cấp dữ liệu từ phiên bản cũ.
  - **Lý do:** Diễn giải hậu quả.


#### PDF 93 · Trang in 76

- **[M] Gốc:** “nghĩa vụ hoàn và chi trả, lập payout chồng nhau, mất phản hồi chuyển tiền, provider reversal và xử lý bị kẹt”
  - **Đề xuất:** nghĩa vụ hoàn tiền và chi trả phát sinh đồng thời, lập khoản chi trả trùng lặp, mất phản hồi chuyển tiền, đảo giao dịch tại nhà cung cấp và tác vụ bị kẹt
  - **Lý do:** Không thêm ca đã kiểm chứng.

- **[M] Gốc:** “Bản ghi môi trường, ảnh triển khai, fixture và hash dữ liệu lưu trữ”
  - **Đề xuất:** Thông tin môi trường, định danh container image triển khai, bộ dữ liệu kiểm thử và giá trị băm của dữ liệu kết quả
  - **Lý do:** Không khẳng định lưu chính binary image nếu chỉ digest.

- **[M] Gốc:** “worker khỏe và protocol cố định về warm-up, trạng thái mới và loại trừ”
  - **Đề xuất:** tiến trình nền hoạt động bình thường và quy trình xác định trước thời gian làm nóng, cách thiết lập lại trạng thái và tiêu chí loại trừ kết quả
  - **Lý do:** Cụ thể.

- **[M] Gốc:** “Soak thực sự dài”
  - **Đề xuất:** Kiểm thử tải duy trì trong thời gian dài hơn
  - **Lý do:** Trang trọng.

- **[M] Gốc:** “giữ những kết quả chưa chắc chắn thành đối tượng có thể phục hồi và kiểm chứng”
  - **Đề xuất:** lưu trạng thái của các giao dịch chưa xác định kết quả để có thể tiếp tục xử lý và đối soát
  - **Lý do:** Nêu giá trị đồ án.


### Tài liệu tham khảo (3 mục)


#### PDF 94 · Trang in 77

- **[M] Gốc:** “Oracle. (), address:”
  - **Đề xuất:** Oracle, [Trực tuyến]. Địa chỉ: …
  - **Lý do:** Không dịch tên tài liệu; chỉnh cấu hình BibLaTeX/IEEE để loại dấu ngoặc rỗng nếu không có ngày xuất bản, theo mẫu trường.

- **[C] Gốc:** “Trestay project repository, Dec. 14, 2026.”
  - **Đề xuất:** Thêm đường dẫn hoặc định danh tài liệu nội bộ (commit, đường dẫn tương đối, tên báo cáo) cho mỗi nguồn nội bộ nếu có.
  - **Lý do:** Nhiều mục chỉ có tên và ngày; cải thiện khả năng truy vết; không tự bịa link.


#### PDF 95 · Trang in 78

- **[M] Gốc:** “visited on 12/14/2026”
  - **Đề xuất:** Truy cập ngày 14/12/2026 (nếu mẫu IEEE tiếng Việt cho phép)
  - **Lý do:** Đồng bộ ngôn ngữ; giữ tên gốc tài liệu tham khảo; tránh thay thủ công từng mục.


### Phụ lục A — API và trạng thái (10 mục)


#### PDF 96 · Trang in 79

- **[M] Gốc:** “các hợp đồng tiêu biểu để đọc cùng đặc tả ca sử dụng”
  - **Đề xuất:** các đặc tả API tiêu biểu có thể đối chiếu với đặc tả ca sử dụng
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “trực tiếp sở hữu tài nguyên, phát lại và trạng thái tài chính”
  - **Đề xuất:** trực tiếp đến quyền truy cập tài nguyên, trả lại kết quả yêu cầu đã xử lý và trạng thái tài chính
  - **Lý do:** Ngữ pháp.

- **[M] Gốc:** “Ca âm cần có”
  - **Đề xuất:** Ca kiểm thử từ chối hoặc dữ liệu không hợp lệ
  - **Lý do:** Negative test.

- **[M] Gốc:** “thao tác yêu cầu side effect”
  - **Đề xuất:** thao tác làm phát sinh thay đổi dữ liệu hoặc giao dịch tài chính
  - **Lý do:** Giữ nghĩa.


#### PDF 97 · Trang in 80

- **[M] Gốc:** “Gửi quoteId đã chấp”
  - **Đề xuất:** Gửi mã báo giá hủy đã được khách chấp nhận (quoteId)
  - **Lý do:** Identifier giữ nguyên. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Hold được commit”
  - **Đề xuất:** Ghi nhận giữ phòng thành công hoặc trả lỗi không đủ điều kiện phân bổ
  - **Lý do:** Tránh mixed English. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Tách quyết định và”
  - **Đề xuất:** Phân biệt quyết định hủy đơn và tiến độ hoàn tiền tại nhà cung cấp
  - **Lý do:** Ô API refund. (Trích đoạn nhận diện ô bảng; sửa toàn bộ ô tương ứng.)

- **[M] Gốc:** “Chuyển trạng thái quản trị booking”
  - **Đề xuất:** Chuyển đổi trạng thái đơn đặt phòng do quản trị viên thực hiện
  - **Lý do:** Tiêu đề.


#### PDF 98 · Trang in 81

- **[M] Gốc:** “handler cần cập nhật tồn, nghĩa vụ, thời điểm và sự kiện tương ứng”
  - **Đề xuất:** bộ xử lý cần cập nhật số lượng phòng, nghĩa vụ tài chính, thời điểm và các sự kiện tương ứng
  - **Lý do:** Không mặc định mọi transition tác động mọi loại dữ liệu; “khi cần”.

- **[M] Gốc:** “Terminal có nghĩa không có chuyển tiếp trong bảng quản trị”
  - **Đề xuất:** Trạng thái kết thúc (terminal state) nghĩa là không có chuyển đổi tiếp theo trong bảng quy tắc dành cho quản trị viên
  - **Lý do:** Không đồng nhất tài chính không thay đổi.


### Phụ lục B — Từ điển dữ liệu (24 mục)


#### PDF 99 · Trang in 82

- **[M] Gốc:** “Trường chọn lọc của hotel_user”
  - **Đề xuất:** Các trường dữ liệu tiêu biểu của hotel_user
  - **Lý do:** Đồng bộ tiêu đề toàn Phụ lục B.

- **[M] Gốc:** “Ngữ cảnh khách sạn”
  - **Đề xuất:** Mã định danh khách sạn
  - **Lý do:** Chỉ áp dụng trường hotel_id; identifier không phải ngữ cảnh.

- **[M] Gốc:** “Cờ chủ cơ sở chính”
  - **Đề xuất:** Đánh dấu chủ cơ sở chính
  - **Lý do:** Từ điển dữ liệu.

- **[M] Gốc:** “Số lượng loại phòng”
  - **Đề xuất:** Số lượng phòng thuộc loại phòng này
  - **Lý do:** Nhầm “số loại phòng” và số lượng phòng.


#### PDF 100 · Trang in 83

- **[M] Gốc:** “Ngày tồn phòng”
  - **Đề xuất:** Ngày áp dụng số lượng phòng
  - **Lý do:** Trường date.

- **[M] Gốc:** “Tổng phân bổ theo ngày”
  - **Đề xuất:** Tổng số phòng được phân bổ để bán trong ngày
  - **Lý do:** Không đồng nhất available.

- **[M] Gốc:** “Ngày trả phòng, không tính một đêm lưu trú”
  - **Đề xuất:** Ngày trả phòng (không thuộc các đêm lưu trú được tính tiền)
  - **Lý do:** Giữ khoảng nửa mở.

- **[M] Gốc:** “Dấu băm nhận diện phiên bản báo giá được chấp nhận”
  - **Đề xuất:** Giá trị băm nhận diện báo giá đã chấp nhận
  - **Lý do:** Cần xác nhận fingerprint thực sự là hash.


#### PDF 101 · Trang in 84

- **[M] Gốc:** “Người mua booking”
  - **Đề xuất:** Mã định danh khách đặt phòng
  - **Lý do:** Trường buyer_id.

- **[M] Gốc:** “Liên kết giữ phòng”
  - **Đề xuất:** Mã định danh bản ghi giữ phòng liên quan
  - **Lý do:** Trường hold_id.

- **[M] Gốc:** “Giá từng đêm được chụp khi đặt phòng”
  - **Đề xuất:** Giá từng đêm được lưu tại thời điểm đặt phòng
  - **Lý do:** Snapshot.

- **[M] Gốc:** “Số lượng loại phòng”
  - **Đề xuất:** Số phòng được đặt thuộc loại phòng này
  - **Lý do:** booking_room.quantity.


#### PDF 102 · Trang in 85

- **[M] Gốc:** “Số tiền của giao dịch hoặc bút toán theo tiền tệ bản ghi”
  - **Đề xuất:** Số tiền giao dịch (theo loại tiền tệ ghi trong bản ghi) đối với transaction.amount; số tiền hoàn trả đối với refund.amount
  - **Lý do:** Không dùng cùng một mô tả cho nhiều trường khác ý.

- **[M] Gốc:** “Hạn quyền nhận xử lý”
  - **Đề xuất:** Thời điểm hết hạn quyền xử lý
  - **Lý do:** lease_until.

- **[M] Gốc:** “Định danh hoàn ở nhà cung cấp”
  - **Đề xuất:** Mã định danh giao dịch hoàn tiền tại nhà cung cấp
  - **Lý do:** provider_refund_id.


#### PDF 103 · Trang in 86

- **[M] Gốc:** “dùng chống xử lý lặp”
  - **Đề xuất:** dùng để nhận diện sự kiện trùng lặp
  - **Lý do:** event_id.

- **[M] Gốc:** “Hướng nợ hoặc có”
  - **Đề xuất:** Loại bút toán: ghi Nợ hoặc ghi Có
  - **Lý do:** direction.

- **[M] Gốc:** “Tài khoản sổ cái nhận dòng ghi Nợ hoặc Có”
  - **Đề xuất:** Mã định danh tài khoản sổ cái được ghi Nợ hoặc Có
  - **Lý do:** ledger_account_id.


#### PDF 104 · Trang in 87

- **[M] Gốc:** “Chuyển sang tài khoản kết nối”
  - **Đề xuất:** Mã định danh giao dịch chuyển tiền đến tài khoản kết nối
  - **Lý do:** provider_transfer_id.

- **[M] Gốc:** “Định danh payout nhà cung cấp”
  - **Đề xuất:** Mã định danh giao dịch chi trả đến tài khoản ngân hàng tại nhà cung cấp
  - **Lý do:** provider_payout_id; kiểm tra đúng loại đối tượng.

- **[M] Gốc:** “Khoản chi trả chứa dòng phân bổ”
  - **Đề xuất:** Mã định danh khoản chi trả chứa mục phân bổ
  - **Lý do:** payout_id.


#### PDF 105 · Trang in 88

- **[M] Gốc:** “Kênh chuyển phát như email hoặc trong ứng dụng”
  - **Đề xuất:** Kênh gửi thông báo, chẳng hạn email hoặc thông báo trong ứng dụng
  - **Lý do:** channel.

- **[M] Gốc:** “Mã mẫu nội dung dùng để kết xuất thông báo”
  - **Đề xuất:** Mã mẫu nội dung dùng để tạo nội dung thông báo
  - **Lý do:** template_key.

- **[M] Gốc:** “Số lần nhận xử lý”
  - **Đề xuất:** Số lần tác vụ được tiếp nhận để xử lý
  - **Lý do:** attempt_count; không tự đổi thành số lần gọi provider.


### Phụ lục C — Tái lập và truy vết (15 mục)


#### PDF 106 · Trang in 89

- **[M] Gốc:** “đánh giá cùng phạm vi với kết quả đã công bố”
  - **Đề xuất:** đánh giá lại hệ thống trong phạm vi tương ứng với các kết quả đã trình bày
  - **Lý do:** Không hứa tái lập thành công.

- **[M] Gốc:** “font Times-like TeX Gyre Termes”
  - **Đề xuất:** phông chữ TeX Gyre Termes có kiểu dáng tương tự Times
  - **Lý do:** Ngôn ngữ.

- **[M] Gốc:** “tài nguyên sinh chung”
  - **Đề xuất:** các tài nguyên được sinh dùng chung cho hai ngôn ngữ
  - **Lý do:** Rõ.

- **[M] Gốc:** “kiểm hash nguồn và liên kết claim”
  - **Đề xuất:** kiểm tra giá trị băm của mã nguồn và liên kết giữa các nhận định với bằng chứng
  - **Lý do:** Xác nhận chức năng make check.

- **[M] Gốc:** “Sau build cần xem lỗi ký tự, tham chiếu chưa giải quyết, tràn bảng”
  - **Đề xuất:** Sau khi biên dịch, cần kiểm tra lỗi hiển thị ký tự, tham chiếu chưa được xác định và bảng vượt quá lề trang
  - **Lý do:** Văn phong.

- **[M] Gốc:** “file JSON đầy đủ”
  - **Đề xuất:** các tệp JSON đầy đủ
  - **Lý do:** Nhất quán tệp.


#### PDF 107 · Trang in 90

- **[M] Gốc:** “Protocol tối thiểu cho lần chạy mới”
  - **Đề xuất:** Quy trình tối thiểu cho lần thực nghiệm mới
  - **Lý do:** Tên bảng.

- **[M] Gốc:** “Commit, dirty state, ảnh digest, migration, cấu hình không bí mật”
  - **Đề xuất:** Mã commit, trạng thái thay đổi chưa commit, digest của container image, phiên bản lược đồ và cấu hình không chứa bí mật
  - **Lý do:** Đóng băng phiên bản.

- **[M] Gốc:** “Mix, tốc độ, thời lượng, VU, cửa sổ lỗi và ngưỡng”
  - **Đề xuất:** Tỷ lệ phân bổ yêu cầu, tốc độ mục tiêu, thời lượng, số người dùng ảo (VU), khoảng thời gian phát sinh lỗi và ngưỡng đánh giá
  - **Lý do:** Protocol tải.

- **[M] Gốc:** “Bảng C.2 ngăn cách thay đổi một biến với thay đổi cả môi trường.”
  - **Đề xuất:** Bảng C.2 xác định các điều kiện cần kiểm soát để phân biệt ảnh hưởng của biến được thay đổi với ảnh hưởng của những biến môi trường khác.
  - **Lý do:** Nêu mục đích.


#### PDF 108 · Trang in 91

- **[M] Gốc:** “ứng rồi ngắt phản hồi”
  - **Đề xuất:** trường hợp mô phỏng mất phản hồi phải thực hiện và lưu giao dịch tại nhà cung cấp mô phỏng trước khi ngắt phản hồi
  - **Lý do:** Câu bắt đầu ở trang PDF 107 và tiếp tục ở trang 108; phân biệt lỗi trước/sau khi giao dịch được thực hiện.

- **[M] Gốc:** “Sổ dữ liệu lưu trữ và truy vết”
  - **Đề xuất:** Danh mục dữ liệu thực nghiệm đã lưu và thông tin truy vết
  - **Lý do:** Tiêu đề.

- **[M] Gốc:** “Tranh chấp / tồn”
  - **Đề xuất:** Xử lý đồng thời / số lượng phòng
  - **Lý do:** Mục phạm vi.

- **[M] Gốc:** “bibliography”
  - **Đề xuất:** danh mục tài liệu tham khảo
  - **Lý do:** Tiếng Việt.

- **[M] Gốc:** “Tài liệu sản phẩm chỉ hỗ trợ so sánh giới hạn; tài liệu kỹ thuật hỗ trợ ngữ nghĩa công nghệ.”
  - **Đề xuất:** Tài liệu sản phẩm được sử dụng để so sánh phạm vi chức năng; tài liệu kỹ thuật là cơ sở giải thích đặc điểm và cách sử dụng công nghệ.
  - **Lý do:** Tránh “ngữ nghĩa công nghệ”.


## 6. Từ khóa rà soát toàn báo cáo

Các số đếm dưới đây được tìm bằng đối sánh văn bản trích xuất từ PDF (không phân biệt hoa/thường); bao gồm tiêu đề, mục lục, bảng và nhãn hình, nên không phải số lỗi văn phong. Từ kỹ thuật trong tên mã, bảng, trạng thái và tài liệu tham khảo có thể cần giữ nguyên. Dùng danh sách trang để tìm nhanh những phần cần thống nhất thêm.

| Từ/cụm từ | Số lần khớp | Trang PDF có kết quả |
|---|---:|---|

| đơn khối mô-đun | 6 | 4, 7, 20, 39, 90 |
| tồn phòng | 39 | 4, 6, 7, 9, 12, 13, 14, 18, 19, 20, 25, 27, 28, 32, 33, 34, 36, 40, 48, 50, 57, 68, 71, 72, 73, 76, 77, 78, 92, 100 |
| tồn giữ | 4 | 34, 40, 97 |
| khả dụng | 15 | 4, 18, 33, 36, 37, 40, 56, 63, 71, 74, 82, 91 |
| booking | 119 | 4, 5, 10, 12, 15, 17, 22, 28, 30, 31, 32, 33, 34, 35, 36, 37, 38, 40, 41, 47, 49, 51, 53, 54, 56, 57, 58, 59, 60, 61, 62, 63, 72, 74, 77, 78, 81, 82, 83, 84, 90, 91, 94, 96, 97, 101, 102, 104, 108 |
| hold | 40 | 10, 15, 17, 33, 34, 40, 49, 51, 56, 57, 63, 66, 67, 71, 74, 77, 78, 96, 97, 100, 108 |
| offer | 5 | 32, 50, 56, 94 |
| checkout | 15 | 13, 32, 34, 37, 39, 41, 57, 63, 67, 76, 77, 92, 94 |
| snapshot | 17 | 17, 32, 34, 36, 50, 51, 56, 59, 62, 94, 95 |
| nhà cung cấp | 39 | 13, 17, 22, 23, 24, 35, 36, 37, 41, 42, 45, 49, 51, 58, 63, 79, 80, 81, 82, 84, 96, 102, 103, 104 |
| provider | 21 | 5, 38, 52, 53, 54, 63, 79, 81, 82, 84, 85, 89, 93, 97, 107, 108 |
| worker | 37 | 17, 23, 33, 36, 39, 40, 46, 47, 56, 58, 60, 61, 65, 72, 74, 78, 79, 80, 81, 82, 85, 87, 93, 97, 107, 108 |
| hiệu ứng | 20 | 17, 23, 38, 42, 52, 54, 58, 65, 79, 80, 81, 82, 84, 87, 90, 91, 93 |
| khóa thuê | 7 | 4, 9, 42, 79, 80 |
| nghĩa vụ bền vững | 4 | 7, 41, 91 |
| nghĩa vụ hoàn mở | 2 | 58, 82 |
| đường ghi | 9 | 59, 61, 62, 72, 77, 87, 89 |
| đường xử lý | 2 | 39, 79 |
| bản chụp | 6 | 8, 17, 22, 36, 51 |
| hình chiếu | 5 | 12, 13, 56, 58, 81 |
| pool | 15 | 38, 43, 61, 75, 85, 87, 93, 107 |
| replica | 15 | 44, 46, 62, 74, 76, 85, 87, 92 |
| telemetry | 3 | 81, 87, 92 |
| fixture | 11 | 17, 78, 82, 84, 85, 92, 93, 107 |
| simulator | 4 | 82, 90, 95 |
| baseline | 4 | 15, 54, 86, 95 |
| verdict | 4 | 81, 85, 88, 89 |
| summary | 4 | 85, 86, 88 |
| raw | 3 | 89, 90, 92 |
| dirty state | 2 | 89, 107 |
| lượt bỏ | 1 | 91 |
| cửa sổ sạch | 2 | 43, 88 |
| tốc độ đề nghị | 2 | 91, 92 |
| tốc độ đạt | 5 | 43, 85, 89, 91, 92 |
| ảnh dựng | 1 | 87 |
| ảnh triển khai | 1 | 93 |
| migration | 7 | 44, 54, 89, 92, 93, 99, 107 |
| protocol | 3 | 16, 93, 107 |
| commit | 16 | 41, 48, 56, 57, 60, 77, 79, 81, 89, 92, 97, 107 |
| rollback | 3 | 57, 60, 78 |
| retry | 6 | 52, 77, 78, 79, 87, 108 |
| media | 15 | 12, 32, 33, 44, 46, 58, 61, 73, 90, 94 |
| analytics | 6 | 32, 58, 59, 61, 87, 90 |
| payout | 29 | 10, 15, 17, 32, 47, 53, 55, 72, 82, 93, 94, 95, 96, 97, 104, 108 |


## 7. Những điểm phải kiểm tra trước khi chấp nhận bản chỉnh sửa

- [ ] Bìa chính và bìa phụ đã thay email minh họa.
- [ ] Thuật ngữ thống nhất ở cả phần nội dung, mục lục, danh mục thuật ngữ, tên bảng và chú thích hình.
- [ ] Đã phân biệt tổng số phòng phân bổ, số phòng đã đặt, số đang giữ và số khả dụng; không xóa hạn chế điều chỉnh tổng trong chức năng quản trị.
- [ ] Không tự thay đổi số liệu kiểm thử 1.195/2, 60, 52, 30, 92 hoặc dữ liệu tải, các công thức, tham số, ngưỡng, trạng thái và khóa.
- [ ] Đã xác nhận thông số thời hạn giữ phòng trên phiên bản mã đã kiểm thử.
- [ ] Transfer đến tài khoản kết nối khác với chi trả ngân hàng; bộ mô phỏng khác nhà cung cấp thực.
- [ ] Kết quả kiểm thử cục bộ không được khái quát thành SLA/công suất sản xuất. Giữ rõ thiếu dữ liệu gốc VM, kết quả chưa kết luận của environment/evidence và thời lượng soak ngắn.
- [ ] Giữ hạn chế về kiểm thử tích hợp chưa bật trong CI, lược đồ tạo từ model chưa bao phủ migration, và kiểm toán/khôi phục chưa được thực hiện.
- [ ] Đã kiểm tra trích dẫn nội bộ có đường dẫn hoặc commit/hash xác định, nếu có; không tự tạo bằng chứng hoặc URL.
- [ ] Đã chấp nhận hoặc từ chối từng góp ý cần xác nhận.
- [ ] Biên dịch lại LaTeX, sinh lại mục lục/danh mục, sơ đồ và biểu đồ có nhãn sửa, rà soát bố cục cả tiếng Việt và tiếng Anh; kiểm tra cảnh báo LaTeX.

## 8. Giới hạn của lần rà soát

Rà soát được thực hiện từ văn bản trích xuất của toàn bộ PDF, có đối chiếu trực quan một số trang mẫu. Không có mã LaTeX, sơ đồ nguồn, bản báo cáo tiếng Anh đầy đủ, mã nguồn sản phẩm hoặc bộ dữ liệu thực nghiệm ở lần này. Vì vậy đây là **vòng rà soát ngôn ngữ theo trang với đề xuất cụ thể**, không phải việc chép lại/chỉnh sửa từng câu trong bản chính, không phải kiểm thử hệ thống và không phải cuộc kiểm tra bố cục trên từng trang. Một số cụm được dẫn là phần ngắn để nhận diện ô bảng; cần mở trang tương ứng khi áp dụng. Các cách dịch được đề xuất là lựa chọn biên tập nhằm làm văn bản đồng nhất, không phải chuẩn thuật ngữ bắt buộc của trường.

Vòng tiếp theo nên thực hiện trực tiếp trên các tệp .tex theo từng chương, lưu diff, kiểm tra nghĩa của từng câu đã thay đổi và biên dịch thử. Không dùng phép thay thế toàn cục thiếu ngữ cảnh. Rà soát lại sau biên tập sẽ giúp phát hiện câu còn sót, lỗi lặp và sai lệch giữa hai bản ngôn ngữ.
