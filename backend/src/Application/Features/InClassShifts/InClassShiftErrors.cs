namespace OralExamination.Application.Features.InClassShifts;

public static class InClassShiftErrors
{
    public const string ShiftNotFound = "Không tìm thấy ca thi trong lớp.";
    public const string ClassNotFound = "Không tìm thấy lớp học phần hoặc lớp đã ngừng hoạt động.";
    public const string LecturerNotAuthorized = "Giảng viên không có quyền quản lý ca thi của lớp học này.";
    public const string InvalidTimeRange = "Thời gian kết thúc ca thi phải lớn hơn hoặc bằng thời gian bắt đầu.";
    public const string ShiftLocked = "Ca thi đã bị khóa một chiều, không thể thay đổi dữ liệu hoặc điểm số.";
    public const string ShiftNotOpen = "Ca thi chưa được giảng viên kích hoạt.";
    public const string ShiftClosed = "Ca thi đã đóng.";
    public const string ShiftNotClosable = "Chỉ ca đang chờ hoặc đang mở mới có thể đóng.";
    public const string ShiftNotActivatable = "Chỉ ca đang chờ mới có thể kích hoạt.";
    public const string StudentNotEnrolled = "Sinh viên không thuộc danh sách lớp học này.";
    public const string InvalidOtpCode = "INVALID_OTP";
    public const string InvalidOtp = "INVALID_OTP: Mã OTP không chính xác hoặc đã hết hạn (chu kỳ 5 phút).";
    public const string ParticipantNotFound = "Sinh viên chưa tham gia ca thi này.";
    public const string AlreadyParticipated = "Bạn đã hoàn thành ca kiểm tra này và không thể tham gia lại.";
    public const string SubmissionNotFound = "Không tìm thấy bài nộp ca thi.";
    public const string DuplicateSubmission = "Sinh viên đã nộp bài cho ca thi này, không thể nộp trùng lặp.";
    public const string QuestionMismatch = "Câu hỏi nộp bài không khớp với đề câu hỏi đã được hệ thống phân bổ cho sinh viên.";
    public const string InvalidCourseQuestion = "Câu hỏi không tồn tại, chưa được phê duyệt hoặc không thuộc môn học của lớp này.";
    public const string InsufficientQuestionPool = "Ngân hàng câu hỏi luyện tập của môn học chưa đủ số lượng câu hỏi đã duyệt (APPROVED) để phân bổ cho ca thi.";
    public const string InvalidPoolMode = "Chế độ nguồn câu hỏi khi tạo ca mới chỉ chấp nhận 'ALL_COURSE_BANK', 'SELECTED_CLOS' hoặc 'QUESTION_TYPES'.";
    public const string LegacySelectedQuestionIdsForbidden = "Form tạo ca mới không cho phép chọn từng câu hỏi thủ công (selectedQuestionIds). Vui lòng chọn nguồn Ngân hàng môn hoặc Theo CLO.";
    public const string Part4ArchetypeNotAllowed = "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Các dạng câu hỏi Part 4 (ORAL_REPRODUCTION, AI_ROLEPLAY, AUDIO_PROMPT_ORAL) không được phép sử dụng trong Kho Luyện tập và Ca thi trên lớp.";
    public const string EmptyTypeAllocations = "UNPROCESSABLE: Vui lòng chọn ít nhất một Loại câu hỏi (Part 1–2–3) và số lượng câu khi dùng chế độ QUESTION_TYPES.";
    public const string DuplicateTypeAllocation = "UNPROCESSABLE: Không được khai báo trùng Loại câu hỏi trong cùng một ca thi.";
    public const string InvalidCourseQuestionType = "UNPROCESSABLE: Một hoặc nhiều Loại câu hỏi đã chọn không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học của lớp này.";
    public const string TypeAllocationCountMismatch = "UNPROCESSABLE: Tổng số câu của các Loại câu hỏi đã chọn phải bằng tổng số câu hỏi mỗi sinh viên.";
    public const string InvalidSelectedQuestionIds = "UNPROCESSABLE: Một hoặc nhiều câu hỏi đã chọn trong giỏ (SelectedQuestionIds) không tồn tại, chưa được phê duyệt (APPROVED), đã ngừng hoạt động, thuộc dạng Part 4 hoặc không thuộc môn học của lớp này.";
    public const string InvalidQuestionItem = "UNPROCESSABLE: INVALID_QUESTION_ITEM: Mã câu hỏi con (questionItemId) không hợp lệ hoặc không thuộc câu hỏi này.";
    public const string EmptySelectedDifficulties = "Vui lòng chọn ít nhất một mức độ câu hỏi (Dễ, Trung bình hoặc Khó).";
    public const string InvalidDifficultyValue = "Mức độ câu hỏi chỉ chấp nhận 'easy', 'medium' hoặc 'hard'.";
    public const string EmptySelectedClos = "Vui lòng chọn ít nhất một chuẩn đầu ra (CLO) đang hoạt động khi dùng chế độ SELECTED_CLOS.";
    public const string InvalidCourseClo = "Một hoặc nhiều CLO đã chọn không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học của lớp này.";
    public const string InvalidScoreRange = "Điểm số phải nằm trong khoảng từ 0.00 đến 10.00 điểm.";
    public const string EmptyAuditReason = "Vui lòng nhập nhận xét hoặc lý do hậu kiểm khi điều chỉnh điểm.";
    public const string EmptyTranscript = "Nội dung bài nói không được để trống.";
    public const string FollowUpDisabled = "Ca thi không bật câu hỏi phụ.";
    public const string InvalidFollowUpRequest = "Dữ liệu câu trả lời chính không được chứa thông tin câu hỏi phụ.";
    public const string InvalidFollowUpParent = "Câu trả lời cha không hợp lệ hoặc không thuộc chuỗi câu hỏi của sinh viên.";
    public const string InvalidFollowUpIndex = "Thứ tự câu hỏi phụ không hợp lệ hoặc vượt quá giới hạn của ca thi.";
    public const string ExamTimeExpired = "Đã hết thời gian làm bài. Bài làm được nộp tự động để AI chấm.";
    public const string ShiftMustBeClosedBeforeFinalizing = "Phải đóng ca thi trước khi chốt sổ điểm.";
    public const string PendingGradingBeforeFinalizing = "Chưa thể chốt sổ vì vẫn còn bài chưa nộp đủ hoặc đang chờ chấm điểm.";
    public const string ParticipantOnHoldCode = "PARTICIPANT_ON_HOLD";

    public static string BuildParticipantOnHoldError(string? holdReason) =>
        "FORBIDDEN: PARTICIPANT_ON_HOLD: Bài làm của bạn đang được Giảng viên tạm khóa để xác minh tại lớp"
        + (!string.IsNullOrWhiteSpace(holdReason) ? $" ({holdReason.Trim()})." : ".");

    public static bool IsPoolSpecificError(string? error)
    {
        if (string.IsNullOrWhiteSpace(error))
        {
            return false;
        }

        return error == InsufficientQuestionPool
            || error == InvalidCourseQuestion
            || error == InvalidCourseClo
            || error == EmptySelectedClos
            || error == EmptySelectedDifficulties
            || error == InvalidDifficultyValue
            || error == Part4ArchetypeNotAllowed
            || error == EmptyTypeAllocations
            || error == DuplicateTypeAllocation
            || error == InvalidCourseQuestionType
            || error == TypeAllocationCountMismatch
            || error == InvalidSelectedQuestionIds
            || error == InvalidQuestionItem
            || error.StartsWith("Thiếu câu hỏi hợp lệ", System.StringComparison.Ordinal)
            || error.StartsWith("Ngân hàng môn không đủ câu hỏi hợp lệ", System.StringComparison.Ordinal)
            || error.StartsWith("Các CLO đã chọn chưa có câu hỏi hợp lệ", System.StringComparison.Ordinal)
            || error.StartsWith("Tổng câu hợp lệ của các CLO đã chọn không đủ", System.StringComparison.Ordinal);
    }

    public static bool IsUnprocessablePoolError(string? error)
    {
        if (string.IsNullOrWhiteSpace(error))
        {
            return false;
        }

        return error.StartsWith("UNPROCESSABLE:", System.StringComparison.OrdinalIgnoreCase)
            || error.Contains("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK", System.StringComparison.OrdinalIgnoreCase)
            || error.Contains("VOICE_ONLY_MODE", System.StringComparison.OrdinalIgnoreCase)
            || error.Contains("INVALID_QUESTION_ITEM", System.StringComparison.OrdinalIgnoreCase)
            || error.Contains("QUESTION_TYPES", System.StringComparison.OrdinalIgnoreCase)
            || error.Contains("TypeAllocations", System.StringComparison.OrdinalIgnoreCase)
            || (error.Contains("SelectedQuestionIds", System.StringComparison.OrdinalIgnoreCase)
                && error != LegacySelectedQuestionIdsForbidden)
            || IsPoolSpecificError(error);
    }
}

