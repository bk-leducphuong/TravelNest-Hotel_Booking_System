# Rà soát và biên tập tiếng Việt — 19/12/2026

Đã rà soát toàn bộ bản tiếng Việt theo `Trestay-Vietnamese-academic-writing-review.md` và 389 mục trong `Trestay-revision-checklist.csv`. Tài liệu góp ý được sử dụng làm căn cứ biên tập, không được coi là bằng chứng thay thế mã nguồn hoặc kết quả thực nghiệm. Các câu chỉ dẫn sửa bài không được đưa vào nội dung báo cáo.

## Tiến độ theo phần

| Phần | Trạng thái | Nội dung đã xử lý |
| --- | --- | --- |
| Bìa | Chờ email chính thức | Giữ thông tin định danh đã cung cấp. Người dùng xác nhận chưa có email chính thức; giữ địa chỉ minh họa cùng ghi chú trên cả hai bìa. |
| Lời cảm ơn, tóm tắt, thuật ngữ | Hoàn tất | Viết lại tóm tắt; đồng bộ hai phần tóm tắt trong cả hai ấn bản; phân biệt hành vi giữ phòng với bản ghi và đại lượng; sửa định nghĩa tính lũy đẳng, sổ cái, snapshot và chi trả ngân hàng. |
| Chương 1 | Hoàn tất | Làm rõ vấn đề, mục tiêu, phạm vi và câu hỏi đánh giá; thay cách diễn đạt dịch sát; giữ giới hạn bằng chứng. |
| Chương 2 | Hoàn tất | Sửa đặc tả chức năng, sáu bảng ca sử dụng, yêu cầu chất lượng và nhãn sơ đồ; phân biệt lựa chọn phòng với khuyến mại. |
| Chương 3 | Hoàn tất | Thống nhất kiến trúc nguyên khối mô-đun, ràng buộc bất biến, giao dịch, quyền xử lý có thời hạn, đối soát và đại lượng kiểm thử tải. |
| Chương 4 | Hoàn tất | Sửa mô tả mô hình, truy vấn, luồng xử lý, giao diện, kiểm thử, triển khai và khả năng quan sát; đồng bộ bảng, chú thích và sơ đồ. |
| Chương 5 | Hoàn tất | Biên tập lập luận về xử lý đồng thời, phục hồi hoàn tiền, kế toán chi trả và tải; giữ công thức, kết quả thất bại, kết quả chưa kết luận và phạm vi mô phỏng. |
| Chương 6 | Hoàn tất | Thống nhất câu trả lời RQ1–RQ3, hạn chế và hướng phát triển; không biến công việc cần bổ sung thành chức năng đã hoàn thành. |
| Tài liệu tham khảo | Hoàn tất | Bỏ ngoặc ngày rỗng; Việt hóa thông tin truy cập; thêm đường dẫn nguồn nội bộ có thật và danh mục nguồn; giữ khóa, tiêu đề, URL và ngày đã ghi. |
| Phụ lục A | Hoàn tất | Sửa mô tả quyền truy cập, đặc tả API và ý nghĩa chuyển đổi trạng thái; giữ nguyên các đường dẫn và mã trạng thái. |
| Phụ lục B | Hoàn tất | Sửa mô tả trong JSON nguồn và bộ sinh, rồi sinh lại từ điển. Phân biệt số phòng theo từng mô hình và số tiền theo từng nghiệp vụ; giữ tên trường, kiểu và độ chính xác. |
| Phụ lục C | Hoàn tất | Sửa quy trình biên dịch, tái lập và kiểm thử; diễn đạt rõ yêu cầu lưu giao dịch tại bộ mô phỏng trước khi ngắt phản hồi. |
| Rà soát toàn cục | Hoàn tất | Kiểm tra thuật ngữ, dấu câu, nhãn được sinh lại, cấu trúc song ngữ, nguồn dữ liệu và bố cục bản biên dịch. |

Danh sách CSV giữ nguyên ID, thứ tự, trích đoạn, đề xuất và lưu ý của từng mục; bổ sung tệp nguồn, kết quả xử lý và ngày rà soát. Có **387 mục đã xử lý** và **2 mục chờ thông tin** (R001–R002: email trên bìa). Các số trang trong cột góp ý là vị trí của bản PDF cũ; tệp nguồn và nhãn LaTeX là cách tra cứu bản đã sửa.

## Quyết định biên tập cần lưu ý

- R078 giữ đại lượng tốc độ gửi tín hiệu qua Socket.IO; không tự đổi thành độ trễ khi nguồn chưa xác định phép đo đó. R248 tiếp tục nói về số yêu cầu chờ lấy kết nối, không đổi sang thời gian chờ.
- R087 được đối chiếu với `HOLD_DURATION_MINUTES = 15` trong `server/modules/booking/services/hold.service.js`. R270 giữ `SAFE_REPLAY_MS = 23 * 3600000` trong `server/modules/payment/services/processRefundAttempt.js`. Đây là đối chiếu mã nguồn, không phải lần kiểm thử mới.
- Giới hạn giảm tổng phòng chỉ kiểm tra số đã đặt, chưa cộng số đang giữ, được giữ trong yêu cầu, đánh giá và kết luận. Không khái quát kết quả của luồng đặt phòng thành bảo đảm cho mọi luồng cập nhật.
- R161 diễn đạt yêu cầu xem xét thủ công khi thiếu điều khoản; không tự khẳng định một chuyển đổi trạng thái đơn đặt phòng. R358 được đối chiếu với luồng tạo mã nhận diện báo giá; không gọi giá trị băm là chữ ký số.
- Chuyển tiền đến tài khoản kết nối khác với chi trả đến ngân hàng. Một giao dịch tại bộ mô phỏng không phải chứng nhận nhà cung cấp thật. Sổ cái cân bằng không chứng minh mọi nghĩa vụ đã được ghi đủ.
- Giữ thiếu dữ liệu thực nghiệm gốc P2, giới hạn cận dưới của tải cục bộ, kết quả môi trường/bằng chứng chưa kết luận, lỗi khi chủ động dừng API, thời lượng tải duy trì chỉ mười phút và các biến gây nhiễu.
- Giữ giới hạn kiểm thử tích hợp chưa bật trong CI, lược đồ được tạo từ mô hình ORM chưa chứng nhận quá trình nâng cấp, cùng việc chưa đánh giá khôi phục bản sao lưu, HA nhiều nút và kiểm toán bảo mật độc lập.
- Ảnh giao diện là bằng chứng đã chụp trước đó và được giữ nguyên. Các sơ đồ có nhãn tiếng Việt được sửa tại nguồn draw.io; tên mô hình, trường và mã trạng thái kỹ thuật được giữ khi cần truy vết.

## Kiểm tra bảo toàn nội dung

Đối chiếu với HEAD trước biên tập không phát hiện khác biệt ở thứ tự và nội dung của 232 khai báo nhãn, 84 lệnh trích dẫn, 76 lệnh tham chiếu chéo, 3 môi trường phương trình, 27 biểu thức toán nội dòng và 1 biểu thức toán hiển thị trong các tệp tiếng Việt cùng phần dùng chung được rà soát. Các đối tượng này có thể bao gồm cả hai nhánh của lệnh song ngữ. Không có số dạng chữ số đã tồn tại bị loại khỏi từng tệp.

Toàn bộ dữ liệu đo trong `shared/experimental-data/curated/results.json` không đổi. Các giá trị ngoài trường tiếng Việt của từ điển dữ liệu và danh sách ca chức năng cũng không đổi. Giữ các kết quả đã ghi: 1.195 kiểm thử đơn vị phía máy chủ đạt, 2 bỏ qua; các giao diện đạt 60/52/30; tích hợp đạt 92. Các con số này vẫn thuộc những lần chạy đã ghi ngày trong báo cáo, không phải kết quả thực thi ngày 19/12.

Toàn bộ 31 nhận định và giới hạn trong danh mục claim được giữ; chỉ thêm ghi chú rà soát. Quan hệ, hình học và kiểu trình bày của cả 29 sơ đồ draw.io không đổi. Các trang tiếng Anh không đổi được giữ bản xuất đã có; 15 trang sơ đồ tiếng Việt được xuất lại. Nhãn biểu đồ tải được sinh lại từ cùng dữ liệu số.

Ba thay đổi dấu băm nguồn đều thuộc tài nguyên biên tập: `shared/data-dictionary.json`, `shared/experimental-data/curated/functional-cases.json` và `scripts/generate-dictionary.py`. Dấu băm trước đó và lý do cập nhật được ghi rõ; bản đầy đủ của danh mục nguồn và hình ảnh trước biên tập được lưu trong `evidence/history/2026-12-19-before-editorial-*.json`. Không cập nhật dấu băm mã ứng dụng hoặc dữ liệu thực nghiệm gốc để bỏ qua sai lệch.

## Biên dịch LaTeX

`make -C graduation-report resources diagrams vi en` đã hoàn tất. Hai bản cuối gồm **113 trang tiếng Việt** và **109 trang tiếng Anh**, khổ A4. Mục lục, danh mục hình/bảng, Biber và tham chiếu đã được sinh lại. Chỉ thu gọn giãn dòng phần tóm tắt tiếng Việt và các danh mục đầu tài liệu để tránh trang chữ ký riêng hoặc trang danh mục gần trống; giữ cỡ chữ và giãn dòng nội dung chính.

Nhật ký cuối không có tham chiếu hoặc trích dẫn chưa xác định, ký tự thiếu, hộp tràn, lỗi Biber hay lỗi biên dịch. Định dạng PDF đầu ra được đặt tương thích với bản xuất sơ đồ PDF 1.7. Thông báo còn lại của Babel cho biết chưa nạp mẫu ngắt từ tiếng Việt; đây không phải lỗi ký tự hoặc tham chiếu. Một số thông báo underfull phản ánh đoạn chưa lấp đầy chiều rộng, không phải chữ vượt lề.

Đã xem ảnh tổng quan của toàn bộ trang tiếng Việt và kiểm tra trực quan các phần thay đổi tiêu biểu ở cả hai ấn bản: tóm tắt, danh mục, bảng ca sử dụng, bảng công nghệ, sơ đồ tuần tự, bảng/biểu đồ tải, tài liệu tham khảo, đặc tả API và từ điển dữ liệu. Không thấy bảng hoặc hình bị cắt, chữ chồng lấn hay ký tự thay thế. Đã sửa vị trí ngắt trang của đoạn sau bảng trách nhiệm mô-đun.

## Kiểm tra nhất quán và nguồn

`make -C graduation-report check` đạt: 6 chương và 3 phụ lục ghép cặp; 238 nhãn ngữ nghĩa; 136 bản ghi nguồn; 31 liên kết nhận định–nguồn; 29 sơ đồ song ngữ, 58 bản xuất vector và 171 quan hệ được giữ. Kiểm tra đạt dấu băm của 35/35 dữ liệu thực nghiệm gốc hiện có. HEAD khác phiên bản được khảo sát là tình trạng đã ghi nhận; mã nguồn được kiểm tra qua dấu băm từng tệp.

`git diff --check` đạt. Không thay đổi mã ứng dụng, không chạy lại thí nghiệm tải hoặc giao dịch tài chính, không truy cập môi trường sản xuất. Những hồ sơ kiểm chứng có ngày cũ được giữ như lịch sử; lần này chỉ xác nhận công việc biên tập và biên dịch tài liệu.
