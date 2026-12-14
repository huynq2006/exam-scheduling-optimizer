import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { commitImport, fetchImportLog, previewImport } from "@/lib/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Kích thước tối đa của một file cấm thi. Danh sách thật chỉ vài trăm KB. */
const MAX_BYTES = 5 * 1024 * 1024;

/** Lịch sử các lần nạp, để đối chiếu khi sinh viên khiếu nại. CHỈ GIÁO VỤ. */
export async function GET() {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  try {
    const rows = await fetchImportLog();
    return NextResponse.json({ history: rows });
  } catch (err) {
    console.error("[api:import] Không đọc được lịch sử nạp danh sách.", err);
    return NextResponse.json({ error: "Không đọc được lịch sử nạp danh sách." }, { status: 503 });
  }
}

/**
 * Nạp danh sách cấm thi từ CSV. CHỈ GIÁO VỤ.
 *
 * `mode=preview` chỉ đọc và đối chiếu, không ghi gì. `mode=commit` mới thật
 * sự ghi. Tách hai bước để người dùng thấy được dòng nào sai trước khi dữ
 * liệu thật bị thay đổi.
 *
 * Người nạp lấy từ phiên đăng nhập, KHÔNG dùng trường `nguoiImport` do client
 * gửi lên (trước đây trường này có thể bị sửa để mạo danh người khác).
 */
export async function POST(request: Request) {
  const auth = await requireRole("giaovu");
  if (!auth.ok) return auth.response;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu gửi lên phải là multipart/form-data có file CSV." },
      { status: 400 },
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Thiếu file CSV." }, { status: 400 });
  }
  if (file.size === 0) {
    return NextResponse.json({ error: "File rỗng." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: `File quá lớn (${Math.round(file.size / 1024)} KB). Giới hạn 5 MB.` },
      { status: 413 },
    );
  }

  const mode = String(form.get("mode") ?? "preview");

  let text: string;
  try {
    text = await file.text();
  } catch (err) {
    console.error("[api:import] Không đọc được nội dung file.", err);
    return NextResponse.json({ error: "Không đọc được nội dung file." }, { status: 400 });
  }

  try {
    if (mode === "commit") {
      const result = await commitImport(file.name, text, auth.user.name);
      return NextResponse.json({ mode: "commit", ...result });
    }

    const preview = await previewImport(file.name, text);
    return NextResponse.json({ mode: "preview", ...preview });
  } catch (err) {
    console.error("[api:import] Không xử lý được file CSV.", err);
    return NextResponse.json({ error: "Không xử lý được file CSV." }, { status: 503 });
  }
}

