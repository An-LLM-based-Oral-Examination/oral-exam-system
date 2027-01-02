using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;

public sealed class GetMyWorkstationTicketQueryHandler : IRequestHandler<GetMyWorkstationTicketQuery, Result<StudentWorkstationTicketResponse>>
{
    private readonly IApplicationDbContext _context;
    private readonly IValidator<GetMyWorkstationTicketQuery> _validator;
    private readonly IStorageService? _storageService;
    private readonly KioskSecurityOptions _kioskSecurityOptions;

    public GetMyWorkstationTicketQueryHandler(
        IApplicationDbContext context,
        IValidator<GetMyWorkstationTicketQuery> validator,
        IStorageService? storageService = null,
        KioskSecurityOptions? kioskSecurityOptions = null)
    {
        _context = context;
        _validator = validator;
        _storageService = storageService;
        _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();
    }

    public async Task<Result<StudentWorkstationTicketResponse>> Handle(
        GetMyWorkstationTicketQuery request,
        CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<StudentWorkstationTicketResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        if (_kioskSecurityOptions.ValidateEntry(request.KioskVersion) is { } entryError)
        {
            return Result<StudentWorkstationTicketResponse>.Failure(
                entryError);
        }

        var actor = await _context.Users.AsNoTracking()
            .FirstOrDefaultAsync(user => user.Id == request.ActorUserId, cancellationToken);
        if (actor is null || !actor.IsActive || actor.Role != UserRole.Student)
        {
            return Result<StudentWorkstationTicketResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (!string.IsNullOrWhiteSpace(request.DeviceId)
            && !OfficialExamDeviceGuard.TryNormalizeDeviceId(request.DeviceId, out _))
        {
            return Result<StudentWorkstationTicketResponse>.Failure(OfficialExamErrors.DeviceIdInvalid);
        }

        var tickets = await _context.StudentExamTickets
            .AsNoTracking()
            .Include(item => item.Shift)
                .ThenInclude(shift => shift.Session)
                    .ThenInclude(session => session!.Course)
            .Include(item => item.Shift).ThenInclude(shift => shift.Session).ThenInclude(session => session!.ExamStructure)
            .Include(item => item.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
            .Include(item => item.SessionSet)
                .ThenInclude(ss => ss!.Structure)
                    .ThenInclude(st => st.Sections)
                        .ThenInclude(sec => sec.Slots)
            .AsSplitQuery()
            .Where(item => item.StudentId == actor.Id)
            .ToListAsync(cancellationToken);

        if (tickets.Count == 0)
        {
            return Result<StudentWorkstationTicketResponse>.Failure(OfficialExamErrors.WorkstationTicketNotFound);
        }

        var openStatus = tickets
            .Where(item => ExamShiftWindow.IsOpenStatus(item.Shift.Status))
            .ToList();
        if (openStatus.Count == 0)
        {
            return Result<StudentWorkstationTicketResponse>.Failure(OfficialExamErrors.ShiftClosed);
        }

        var inWindow = openStatus
            .Where(item =>
            {
                var hasStartedOnKioskOrBeyond = !string.Equals(item.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase)
                    && (!string.Equals(item.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase)
                        || !string.IsNullOrWhiteSpace(item.DeviceId)
                        || item.DeviceUnlockCount > 0
                        || item.ExamStartedAt.HasValue);
                return ExamShiftWindow.ContainsPreShiftCheckInWindow(item.Shift, request.AtUtc)
                    || (hasStartedOnKioskOrBeyond && ExamShiftWindow.CanReconnect(item, request.AtUtc));
            })
            .ToList();
        if (inWindow.Count == 0)
        {
            return Result<StudentWorkstationTicketResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
        }

        if (inWindow.Count > 1)
        {
            return Result<StudentWorkstationTicketResponse>.Failure(OfficialExamErrors.OverlappingShifts);
        }

        var ticket = inWindow[0];

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket,
            request.DeviceId,
            request.KioskSessionToken,
            requireSessionToken: false,
            allowUnlockedPendingRebind: true, allowRecovery: true);
        if (deviceError is not null)
        {
            return Result<StudentWorkstationTicketResponse>.Failure(deviceError);
        }

        if (string.IsNullOrWhiteSpace(ticket.DeviceId)
            && OfficialExamDeviceGuard.TryNormalizeDeviceId(request.DeviceId, out var normalizedDeviceId)
            && await OfficialExamDeviceBindingPolicy.IsRevokedPreviousDevicePendingRebindAsync(
                _context, ticket, normalizedDeviceId, isSealedRetry: false, cancellationToken))
        {
            return Result<StudentWorkstationTicketResponse>.Failure(OfficialExamErrors.DeviceMismatch);
        }

        var hasBoundDevice = !string.IsNullOrWhiteSpace(ticket.DeviceId)
            && !string.IsNullOrWhiteSpace(ticket.DeviceSessionTokenHash);
        var sessionTokenSatisfied = hasBoundDevice
            && OfficialExamDeviceGuard.VerifySessionToken(request.KioskSessionToken, ticket.DeviceSessionTokenHash);

        var nowUtc = TicketSectionClockHelper.AsUtc(request.AtUtc);
        var hasReachedShiftStart = ticket.Shift.StartTime == default
            || nowUtc >= TicketSectionClockHelper.AsUtc(ticket.Shift.StartTime);
        var isBeforeShiftEnd = ticket.Shift.EndTime == default
            || nowUtc < TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime);
        var canExposeQuestions =
            sessionTokenSatisfied && ticket.ResumeState is not ("HOLD" or "RESUME_READY" or "BLOCKED" or "SYNC_ONLY" or "SEALED_SYNC")
            && !ticket.IsLocked
            && hasReachedShiftStart
            && isBeforeShiftEnd
            && string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
            && ticket.Shift.IsExamPublished
            && string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal);
        var hasStartedExam = ticket.ExamStartedAt.HasValue;
        var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
        var examSetId = ticket.SessionSet?.ExamSetId;
        string? examSetCode = null;
        IReadOnlyList<WorkstationExamQuestionDto>? workstationQuestions = null;
        IReadOnlyList<KioskExamSectionDto>? kioskSections = null;
        IReadOnlyList<KioskSectionStateDto> sectionStates = [];
        Guid? activeSectionId = null;
        IReadOnlyList<KioskMediaPreCacheItemDto> mediaPreCache = [];

        var rawSectionStates = await _context.TicketSectionStates
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .OrderBy(s => s.SectionOrderIndex)
            .ToListAsync(cancellationToken);
        if (rawSectionStates.Count > 0)
        {
            sectionStates = TicketSectionClockHelper.ToDtos(rawSectionStates, nowUtc);
            activeSectionId = TicketSectionClockHelper.GetActiveSection(rawSectionStates)?.SectionId;
        }

        var rawSlotStates = await _context.TicketSlotStates
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .OrderBy(s => s.SlotOrderInSection)
            .ToListAsync(cancellationToken);
        var timedSections = rawSlotStates.Where(s => s.AllocatedSeconds.HasValue)
            .Select(s => s.SectionStateId).ToHashSet();
        var timedSectionIds = rawSectionStates.Where(s => timedSections.Contains(s.Id))
            .Select(s => s.SectionId).ToHashSet();

        List<ExamSetQuestion> examSetQuestions = [];
        Dictionary<Guid, CourseQuestionType> questionTypesById = [];
        if (ticket.SessionSet is not null)
        {
            examSetQuestions = await _context.ExamSetQuestions
                .AsNoTracking()
                .Include(esq => esq.ExamQuestion)
                    .ThenInclude(q => q.Items)
                .Include(esq => esq.ExamQuestion)
                    .ThenInclude(q => q.Course)
                        .ThenInclude(c => c!.AcademicProgram)
                .Include(esq => esq.StructureSlot)
                    .ThenInclude(sl => sl!.Section)
                .Include(esq => esq.StructureSlot).ThenInclude(sl => sl!.QuestionType)
                .AsSplitQuery()
                .Where(esq => esq.ExamSetId == ticket.SessionSet.ExamSetId && esq.ExamQuestion != null)
                .OrderBy(esq => esq.OrderIndex)
                .ToListAsync(cancellationToken);

            var typeIds = examSetQuestions
                .SelectMany(esq => new[] { esq.ExamQuestion.QuestionTypeId, esq.StructureSlot?.QuestionTypeId ?? Guid.Empty })
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();
            if (typeIds.Count > 0)
            {
                questionTypesById = await _context.CourseQuestionTypes
                    .AsNoTracking()
                    .Where(qt => typeIds.Contains(qt.Id))
                    .ToDictionaryAsync(qt => qt.Id, cancellationToken);
            }
        }

        if (!request.SupportsRoleplay && ticket.ResumeState is not ("SYNC_ONLY" or "SEALED_SYNC") &&
            examSetQuestions.Any(q => OfficialExamHandedOverSetResolver.ResolveSlotConfig(q).RoleplayResponseMode != null))
            return Result<StudentWorkstationTicketResponse>.Failure("CONFLICT: ROLEPLAY_CLIENT_REQUIRED");

        var aggregateConfig = OfficialExamHandedOverSetResolver.ResolveTicketAggregateFallback(examSetQuestions);

        // A sealed or sync-only retry needs routing identifiers, never prompts, media, grading data or previous answers.
        if (sessionTokenSatisfied
            && ticket.ResumeState is ("SEALED_SYNC" or "SYNC_ONLY")
            && !ticket.IsLocked
            && hasReachedShiftStart
            && hasStartedExam
            && string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal)
            && string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
            && ticket.Shift.IsExamPublished)
        {
            var maskedQuestions = examSetQuestions.Select(esq =>
            {
                var sc = OfficialExamHandedOverSetResolver.ResolveSlotConfig(esq, examSetQuestions.Count);
                var resolvedQuestionType = (esq.StructureSlot is not null && questionTypesById.TryGetValue(esq.StructureSlot.QuestionTypeId, out var slotQt)
                        ? slotQt
                        : null)
                    ?? questionTypesById.GetValueOrDefault(esq.ExamQuestion.QuestionTypeId);
                var typeCode = resolvedQuestionType?.Code?.Trim().ToUpperInvariant();
                var resolvedArchetypeCode = resolvedQuestionType?.ArchetypeCode ?? sc.ArchetypeCode;
                var resolvedGradingMode = esq.StructureSlot is not null && SlotGradingMode.IsValid(esq.StructureSlot.GradingMode)
                    ? sc.GradingMode
                    : QuestionArchetype.GetDefaultGradingMode(resolvedArchetypeCode);
                return new WorkstationExamQuestionDto(esq.ExamQuestionId, esq.OrderIndex, "—", "—", "—", "—",
                    StructureSlotId: sc.StructureSlotId, SectionId: sc.SectionId, SectionOrderIndex: sc.SectionOrderIndex,
                    SlotOrderInSection: sc.SlotOrderInSection, InputMode: sc.InputMode, GradingMode: resolvedGradingMode,
                    ArchetypeCode: resolvedArchetypeCode, MaxReRecordings: sc.MaxReRecordings,
                    QuestionTypeCode: typeCode,
                    Items: (esq.ExamQuestion.Items ?? []).OrderBy(item => item.OrderIndex)
                        .Select(item => new KioskQuestionItemDto(item.Id, item.OrderIndex, "—", 1m)).ToList());
            }).ToList();
            workstationQuestions = maskedQuestions;

            var orderedMaskedSections = (ticket.SessionSet?.Structure?.Sections ?? [])
                .OrderBy(s => s.OrderIndex)
                .ToList();
            kioskSections = orderedMaskedSections
                .Select(sec => new KioskExamSectionDto(
                    sec.Id,
                    sec.OrderIndex,
                    "—",
                    null,
                    sec.DurationMinutes,
                    maskedQuestions
                        .Where(q => q.SectionId == sec.Id)
                        .OrderBy(q => q.SlotOrderInSection)
                        .ThenBy(q => q.OrderIndex)
                        .Select(q => q.QuestionId)
                        .ToList(),
                    HasStrictSlotTimers: timedSectionIds.Contains(sec.Id),
                    AllowSlotCarryOver: timedSectionIds.Contains(sec.Id) && sec.AllowSlotCarryOver,
                    SlotIds: (sec.Slots ?? [])
                        .OrderBy(sl => sl.SlotOrderInSection)
                        .Select(sl => sl.Id)
                        .ToList()))
                .ToList();
        }

        if (canExposeQuestions && ticket.SessionSet is not null)
        {
            examSetCode = ticket.SessionSet.ExamSet?.SetCode;

            var mediaBundle = hasStartedExam
                ? await TicketMediaPreCacheHelper.BuildFromExamSetQuestionsAsync(
                    _storageService,
                    examSetQuestions,
                    cancellationToken)
                : TicketMediaPreCacheBundle.Empty;
            mediaPreCache = mediaBundle.MediaPreCache;

            var savedWritingDrafts = await _context.ExamQuestionSubmissions
                .AsNoTracking()
                .Where(s => s.TicketId == ticket.Id && !s.IsFollowUp && s.WrittenAnswerText != null)
                .OrderByDescending(s => s.DraftVersion)
                .ThenByDescending(s => s.SubmittedAt)
                .Select(s => new KioskWritingDraftStateDto(
                    s.Id,
                    s.ExamQuestionId,
                    s.QuestionItemId,
                    s.WrittenAnswerText!,
                    s.DraftVersion,
                    s.SubmittedAt,
                    s.GradingStatus != "draft"))
                .ToListAsync(cancellationToken);

            var draftByQuestionId = savedWritingDrafts
                .Where(d => d.QuestionItemId is null)
                .GroupBy(d => d.QuestionId)
                .ToDictionary(g => g.Key, g => g.First());

            var draftByItemId = savedWritingDrafts
                .Where(d => d.QuestionItemId.HasValue)
                .GroupBy(d => d.QuestionItemId!.Value)
                .ToDictionary(g => g.Key, g => g.First());

            var recordings = await _context.ExamQuestionSubmissions.AsNoTracking()
                .Where(s => hasStartedExam && s.TicketId == ticket.Id && !s.IsFollowUp && s.FollowUpIndex == 0
                    && s.AudioVerifiedAt != null && s.AudioObjectKey != null)
                .Select(s => new { s.ExamQuestionId, s.QuestionItemId, s.RecordingCount, s.AudioObjectKey, s.SelectedTakeNumber,
                    s.RecordingFinalized, Takes = s.RecordingTakes.Select(t => new { t.TakeNumber, t.ObjectKey }).ToList() })
                .ToListAsync(cancellationToken);
            var recordingsByQuestion = recordings.ToLookup(s => s.ExamQuestionId);
            var sectionDeadline = TicketSectionClockHelper.GetActiveSection(rawSectionStates)?.DeadlineUtc;
            var playbackDeadline = sectionDeadline ?? effectiveExamDeadline;
            if (effectiveExamDeadline.HasValue && playbackDeadline.HasValue)
                playbackDeadline = TicketSectionClockHelper.MinUtc(effectiveExamDeadline.Value, playbackDeadline.Value);

            var questionDtos = new List<WorkstationExamQuestionDto>(examSetQuestions.Count);
            foreach (var esq in examSetQuestions)
            {
                var sc = OfficialExamHandedOverSetResolver.ResolveSlotConfig(esq, examSetQuestions.Count);
                var resolvedQuestionType = (esq.StructureSlot is not null && questionTypesById.TryGetValue(esq.StructureSlot.QuestionTypeId, out var slotQt)
                        ? slotQt
                        : null)
                    ?? questionTypesById.GetValueOrDefault(esq.ExamQuestion.QuestionTypeId);
                var typeCode = resolvedQuestionType?.Code?.Trim().ToUpperInvariant();
                var resolvedTypeName = resolvedQuestionType?.Name ?? sc.QuestionTypeName;
                var resolvedArchetypeCode = resolvedQuestionType?.ArchetypeCode ?? sc.ArchetypeCode;
                var audioOnly = string.Equals(typeCode, "AUDIO_QA", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(resolvedArchetypeCode, QuestionArchetype.AudioPromptOral, StringComparison.OrdinalIgnoreCase);

                mediaBundle.QuestionAudioUrls.TryGetValue(esq.ExamQuestionId, out var signedAudio);
                draftByQuestionId.TryGetValue(esq.ExamQuestionId, out var savedDraft);

                // Tuyệt đối KHÔNG lộ ExpectedAnswer / ScoringNotes sang Kiosk thí sinh!
                // Ở Lobby (chưa bấm Bắt đầu — !hasStartedExam), chỉ giữ metadata slot (để questions.length > 0 tương thích Desktop Kiosk v2.0)
                // và ẩn toàn bộ nội dung đề thi để chống rò rỉ đề trước khi chạy đồng hồ.
                if (!hasStartedExam)
                {
                    questionDtos.Add(new WorkstationExamQuestionDto(
                        esq.ExamQuestionId,
                        esq.OrderIndex,
                        "Nội dung đang chờ bắt đầu",
                        string.Empty,
                        esq.ExamQuestion.BloomLevel,
                        esq.ExamQuestion.Difficulty,
                        null,
                        null,
                        sc.StructureSlotId,
                        sc.SectionId,
                        sc.SectionOrderIndex,
                        sc.SlotOrderInSection,
                        resolvedTypeName,
                        sc.MaxPoints,
                        sc.InputMode,
                        sc.TranscriptBufferSeconds,
                        sc.HasFollowUp,
                        sc.MaxFollowUpQuestions,
                        ArchetypeCode: resolvedArchetypeCode,
                        GradingMode: sc.GradingMode,
                        DurationSeconds: sc.DurationSeconds,
                        PrepSeconds: null,
                        MinSubItems: sc.MinSubItems,
                        MaxSubItems: sc.MaxSubItems,
                        ContextSourceSlotId: sc.ContextSourceSlotId,
                        MaxAudioPlays: sc.MaxAudioPlays,
                        MaxReRecordings: sc.MaxReRecordings,
                        AllowRecordingPlayback: sc.AllowRecordingPlayback,
                        RecordingStates: [],
                        AllowNotepad: sc.AllowNotepad,
                        KeepStimulusVisible: sc.KeepStimulusVisible,
                        AudioObjectKey: esq.ExamQuestion.AudioObjectKey,
                        AudioPresignedUrl: null,
                        AudioPresignedExpiresAt: null,
                        AuthoringConfigJson: null,
                        QuestionTypeCode: typeCode,
                        Items: [],
                        SavedWritingDraft: null,
                        EnglishStt: SpeechCourseLanguage.UsesEnglishStt(esq.ExamQuestion.Course?.AcademicProgram?.Code, esq.ExamQuestion.Course?.Code)));
                    continue;
                }

                var recordingStates = new List<KioskRecordingStateDto>();
                foreach (var recording in recordingsByQuestion[esq.ExamQuestionId])
                {
                    async Task<string?> SignAsync(string? objectKey)
                    {
                        string? url = null;
                        if (sc.AllowRecordingPlayback && sc.SectionId == activeSectionId
                            && playbackDeadline is DateTime deadline && deadline > nowUtc
                            && _storageService is not null && objectKey is string key
                            && key.StartsWith($"official-exams/{ticket.ShiftId:D}/{ticket.Id:D}/", StringComparison.Ordinal))
                        {
                            var lifetime = TicketSectionClockHelper.MinUtc(deadline, nowUtc.AddMinutes(5)) - nowUtc;
                            try
                            {
                                var signed = await _storageService.CreatePresignedDownloadUrlAsync(key, lifetime, cancellationToken);
                                url = signed.DownloadUrl;
                            }
                            catch (Exception) when (!cancellationToken.IsCancellationRequested)
                            {
                                // Playback is optional. Preserve the saved count and let the student resume.
                            }
                        }
                        return url;
                    }
                    var options = new List<KioskRecordingTakeDto>();
                    foreach (var take in recording.Takes.OrderBy(t => t.TakeNumber))
                        options.Add(new(take.TakeNumber, await SignAsync(take.ObjectKey)));
                    var selected = recording.SelectedTakeNumber ?? recording.RecordingCount;
                    var playback = options.Count > 0 ? options.Find(t => t.TakeNumber == selected)?.PlaybackUrl
                        : await SignAsync(recording.AudioObjectKey);
                    recordingStates.Add(new(recording.QuestionItemId, recording.RecordingCount, playback,
                        selected, recording.RecordingFinalized, options));
                }

                var hints = SlotPresentationRules.ReadClozeHints(esq.ExamQuestion.Content);
                var maskWords = hints.Count > 0 && (typeCode == "READ_ALOUD_CLOZE" ||
                    resolvedArchetypeCode == QuestionArchetype.OralClozeReadAloud);
                var kioskItems = (esq.ExamQuestion.Items ?? [])
                    .OrderBy(i => i.OrderIndex)
                    .Select(i =>
                    {
                        mediaBundle.ItemTtsAudioUrls.TryGetValue(i.Id, out var signedTts);
                        draftByItemId.TryGetValue(i.Id, out var itemDraft);
                        var itemHasSignedAudio = !string.IsNullOrWhiteSpace(i.PromptTtsAudioKey)
                            && signedTts is not null;
                        return new KioskQuestionItemDto(
                            Id: i.Id,
                            OrderIndex: i.OrderIndex,
                            PromptText: maskWords ? hints.FirstOrDefault(h => h.Index == i.OrderIndex).Hint ?? "___" : (audioOnly && itemHasSignedAudio) ? string.Empty : i.PromptText,
                            InternalWeight: i.InternalWeight,
                            PromptTtsAudioKey: i.PromptTtsAudioKey,
                            PromptTtsPresignedUrl: signedTts?.DownloadUrl,
                            PromptTtsPresignedExpiresAt: signedTts?.ExpiresAt,
                            SavedWritingDraft: itemDraft);
                    })
                    .ToList();

                questionDtos.Add(new WorkstationExamQuestionDto(
                    esq.ExamQuestionId,
                    esq.OrderIndex,
                    // A lecturer title can reveal a missing word even when the prompt is masked.
                    maskWords ? "Read aloud" : audioOnly ? "Nghe và trả lời" : esq.ExamQuestion.Title,
                    audioOnly ? string.Empty : esq.ExamQuestion.Content,
                    esq.ExamQuestion.BloomLevel,
                    esq.ExamQuestion.Difficulty,
                    audioOnly ? null : esq.ExamQuestion.ImageUrl,
                    audioOnly ? null : esq.ExamQuestion.ImageDescription,
                    sc.StructureSlotId,
                    sc.SectionId,
                    sc.SectionOrderIndex,
                    sc.SlotOrderInSection,
                    resolvedTypeName,
                    sc.MaxPoints,
                    sc.InputMode,
                    sc.TranscriptBufferSeconds,
                    sc.HasFollowUp,
                    sc.MaxFollowUpQuestions,
                    ArchetypeCode: resolvedArchetypeCode,
                    GradingMode: sc.GradingMode,
                    DurationSeconds: sc.DurationSeconds,
                    PrepSeconds: null,
                    MinSubItems: sc.MinSubItems,
                    MaxSubItems: sc.MaxSubItems,
                    ContextSourceSlotId: sc.ContextSourceSlotId,
                    MaxAudioPlays: sc.MaxAudioPlays,
                    AllowNotepad: sc.AllowNotepad,
                    KeepStimulusVisible: sc.KeepStimulusVisible,
                    AudioObjectKey: esq.ExamQuestion.AudioObjectKey,
                    AudioPresignedUrl: signedAudio?.DownloadUrl,
                    AudioPresignedExpiresAt: signedAudio?.ExpiresAt,
                    AuthoringConfigJson: KioskQuestionPresentation.ForTicket(
                        esq.ExamQuestion.AuthoringConfigJson, typeCode, resolvedArchetypeCode, kioskItems.Count),
                    QuestionTypeCode: typeCode,
                    Items: kioskItems,
                    MaxReRecordings: sc.MaxReRecordings,
                    AllowRecordingPlayback: sc.AllowRecordingPlayback,
                    RoleplayResponseMode: sc.RoleplayResponseMode,
                    RoleplayFinished: ticket.FinishedRoleplayQuestionIds.Contains(esq.ExamQuestionId),
                    RecordingStates: recordingStates,
                    SavedWritingDraft: savedDraft,
                    EnglishStt: SpeechCourseLanguage.UsesEnglishStt(esq.ExamQuestion.Course?.AcademicProgram?.Code, esq.ExamQuestion.Course?.Code)));
            }
            workstationQuestions = questionDtos;

            var orderedSections = (ticket.SessionSet.Structure?.Sections ?? [])
                .OrderBy(s => s.OrderIndex)
                .ToList();

            kioskSections = orderedSections
                .Select(sec => new KioskExamSectionDto(
                    sec.Id,
                    sec.OrderIndex,
                    sec.Title,
                    sec.Description,
                    sec.DurationMinutes,
                    questionDtos
                        .Where(q => q.SectionId == sec.Id)
                        .OrderBy(q => q.SlotOrderInSection)
                        .ThenBy(q => q.OrderIndex)
                        .Select(q => q.QuestionId)
                        .ToList(),
                    HasStrictSlotTimers: timedSectionIds.Contains(sec.Id),
                    AllowSlotCarryOver: timedSectionIds.Contains(sec.Id) && sec.AllowSlotCarryOver,
                    SlotIds: (sec.Slots ?? [])
                        .OrderBy(sl => sl.SlotOrderInSection)
                        .Select(sl => sl.Id)
                        .ToList()))
                .ToList();
        }

        var slotStates = TicketSlotClockHelper.ToDtos(rawSlotStates, rawSectionStates, nowUtc);
        var activeSlot = TicketSlotClockHelper.GetActiveTimedSlot(rawSlotStates);
        var activeSlotRemainingSeconds = TicketSectionClockHelper.ComputeRemainingSeconds(activeSlot?.DeadlineUtc, nowUtc);

        var followUps = canExposeQuestions && hasStartedExam
            ? await _context.ExamQuestionSubmissions
                .AsNoTracking()
                .Where(s => s.TicketId == ticket.Id && (s.IsFollowUp || s.GeneratedFollowUpPrompt != null || (s.AudioVerifiedAt != null && (s.RecordingFinalized || s.SelectedTakeNumber == null))))
                .OrderBy(s => s.SubmittedAt)
                .ThenBy(s => s.FollowUpIndex)
                .Select(s => new WorkstationFollowUpItemDto(
                    s.Id,
                    s.ParentSubmissionId,
                    s.ExamQuestionId,
                    s.FollowUpIndex,
                    s.RoleplayResponseMode == null ? s.FollowUpPrompt : null,
                    s.RoleplayResponseMode == null ? s.GeneratedFollowUpPrompt :
                        s.RoleplayResponseMode == "AUDIO_ONLY" || ticket.FinishedRoleplayQuestionIds.Contains(s.ExamQuestionId) ||
                        _context.ExamQuestionSubmissions.Any(later => later.TicketId == s.TicketId &&
                            later.ExamQuestionId == s.ExamQuestionId && later.FollowUpIndex > s.FollowUpIndex)
                            ? null : s.GeneratedFollowUpPrompt,
                    s.RoleplayResponseMode == null ? s.TranscriptWhisper : null,
                    s.AudioObjectKey ?? s.AudioR2Url,
                    s.AudioHashSha256,
                    s.QuestionItemId, s.RoleplayResponseMode, s.FollowUpGenerationStatus, s.RoleplayPlaybackState,
                    s.RoleplayResponseMode == null ? null : s.SubmittedAt,
                    ticket.FinishedRoleplayQuestionIds.Contains(s.ExamQuestionId), s.RoleplayRetryAttempts))
                .ToListAsync(cancellationToken)
            : new List<WorkstationFollowUpItemDto>();

        var submittedQuestionItemIds = canExposeQuestions && hasStartedExam
            ? await _context.ExamQuestionSubmissions
                .AsNoTracking()
                .Where(s => s.TicketId == ticket.Id
                    && s.QuestionItemId != null
                    && s.FollowUpIndex == 0
                    && s.GradingStatus != "draft"
                    && (s.RecordingFinalized || s.SelectedTakeNumber == null || !string.IsNullOrWhiteSpace(s.WrittenAnswerText)))
                .Select(s => s.QuestionItemId!.Value)
                .Distinct()
                .ToListAsync(cancellationToken)
            : new List<Guid>();

        var blurCount = await OfficialExamAntiCheatHelper.CountActiveWindowBlursAsync(
            _context,
            ticket.Id,
            ticket.LastDeviceUnlockedAt,
            cancellationToken);

        var isKioskLocked = ticket.IsLocked || ticket.Status is
            ExamTicketStatus.Submitted or
            ExamTicketStatus.AiGraded or
            ExamTicketStatus.Audited or
            ExamTicketStatus.Published or
            ExamTicketStatus.Locked;

        ExamStructure? fallbackCourseStructure = null;
        if (!ticket.SessionSetId.HasValue
            && ticket.Shift.Session?.ExamStructure is null
            && ticket.Shift.Session?.CourseId is Guid sessionCourseId
            && sessionCourseId != Guid.Empty)
        {
            fallbackCourseStructure = await _context.ExamStructures
                .AsNoTracking()
                .Where(structure => structure.CourseId == sessionCourseId
                    && structure.StructureKind == ExamStructureKind.Official
                    && structure.IsActive)
                .OrderByDescending(structure => structure.Version)
                .ThenByDescending(structure => structure.CreatedAt)
                .FirstOrDefaultAsync(cancellationToken);
        }

        var remainingStrikes = Math.Max(0, OfficialExamRules.WindowBlurLockThreshold - blurCount);
        var remainingExamSeconds = TicketSectionClockHelper.ComputeRemainingSeconds(effectiveExamDeadline, nowUtc);

        var latestSessionIncident = await _context.OperationalIncidents()
            .AsNoTracking()
            .Where(i => i.TicketId == ticket.Id && i.Kind == "SESSION_INTERRUPTED")
            .OrderByDescending(i => i.ConsumedAt ?? i.ReportedAt)
            .Select(i => new { i.Id, i.Status, i.DetectedAt })
            .FirstOrDefaultAsync(cancellationToken);
        string? workstationRecoveryMode = null;
        int? workstationFrozenRemainingSeconds = null;
        int? workstationFrozenRemainingSlotSeconds = null;
        DateTime? workstationShiftEndTimeUtc = ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
            : null;
        DateTime? workstationShiftCeilingUtc = ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ExamShiftWindow.EndFor(ticket, ticket.Shift))
            : null;
        if (latestSessionIncident is not null)
        {
            var incidentCause = await _context.AuditLogs
                .AsNoTracking()
                .Where(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == latestSessionIncident.Id)
                .OrderByDescending(a => a.CreatedAt)
                .Select(a => a.Action)
                .FirstOrDefaultAsync(cancellationToken);
            workstationRecoveryMode = RecoveryHandler.ResolveRecoveryMode(incidentCause);
            var activeSectionDto = sectionStates?.FirstOrDefault(s => string.Equals(s.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal));
            var activeDeadline = activeSectionDto?.DeadlineUtc ?? effectiveExamDeadline;
            var referenceUtc = ticket.ResumeState is "HOLD" or "RESUME_READY" && workstationRecoveryMode == "FREEZE"
                ? TicketSectionClockHelper.AsUtc(latestSessionIncident.DetectedAt)
                : nowUtc;
            workstationFrozenRemainingSeconds = RecoveryHandler.ComputeClampedFrozenRemainingSeconds(
                activeDeadline,
                referenceUtc,
                workstationShiftCeilingUtc,
                nowUtc);
            if (activeSlot?.DeadlineUtc is not null)
            {
                workstationFrozenRemainingSlotSeconds = RecoveryHandler.ComputeClampedFrozenRemainingSeconds(
                    activeSlot.DeadlineUtc,
                    referenceUtc,
                    workstationShiftCeilingUtc,
                    nowUtc);
            }
        }

        return Result<StudentWorkstationTicketResponse>.Success(new StudentWorkstationTicketResponse(
            ticket.Id,
            ticket.ShiftId,
            ticket.Shift.ShiftName,
            ticket.Shift.RoomLab,
            ticket.Shift.StartTime,
            ExamShiftWindow.EndFor(ticket),
            ticket.Shift.Status,
            ticket.Shift.Session?.Title ?? string.Empty,
            ticket.StudentId,
            ticket.SeatNumber,
            ticket.Status,
            examSetId,
            examSetCode,
            aggregateConfig.InputMode,
            aggregateConfig.TranscriptBufferSeconds ?? 60,
            aggregateConfig.HasFollowUp,
            aggregateConfig.MaxFollowUpQuestions,
            workstationQuestions,
            ticket.Shift.IsExamPublished,
            isKioskLocked,
            ticket.DeviceId,
            ticket.DeviceLockedAt,
            ticket.DeviceUnlockCount,
            blurCount,
            OfficialExamRules.MaxAllowedWindowBlurs,
            OfficialExamRules.WindowBlurLockThreshold,
            remainingStrikes,
            nowUtc,
            ticket.Shift.Session?.ExamAttemptType ?? OfficialExamAttemptType.FinalExam,
            followUps,
            ticket.SessionSetId,
            ticket.ExamStartedAt,
            effectiveExamDeadline,
            remainingExamSeconds,
            activeSectionId,
            kioskSections,
            sectionStates,
            ActiveSlotId: activeSlot?.SlotId,
            ActiveSlotDeadlineUtc: activeSlot?.DeadlineUtc,
            ActiveSlotRemainingSeconds: activeSlotRemainingSeconds,
            SlotStates: slotStates,
            MediaPreCache: mediaPreCache,
            SubmittedQuestionItemIds: submittedQuestionItemIds,
            ExamCode: ticket.ExamCode,
            ExamDistributionMode: ticket.Shift.Session?.ExamDistributionMode,
            CourseCode: ticket.Shift.Session?.Course?.Code,
            CourseName: ticket.Shift.Session?.Course?.Name,
            HasCheckInPhoto: !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey),
            CheckInPhotoCapturedAtUtc: ticket.CheckInPhotoCapturedAt,
            RequireCheckInPhoto: !string.Equals(ticket.Shift.CheckInPhotoPolicy, CheckInPhotoPolicy.Disabled, StringComparison.Ordinal),
            CheckInPhotoPolicy: ticket.Shift.CheckInPhotoPolicy,
            DirectCheckInVerificationStatus: ticket.DirectCheckInVerificationStatus,
            DirectCheckInVerificationRequestedAtUtc: ticket.DirectCheckInVerificationRequestedAt,
            DirectCheckInVerificationConfirmedAtUtc: ticket.DirectCheckInVerificationConfirmedAt,
            ResumeState: ticket.ResumeState,
            CompensatedSeconds: ticket.CompensatedSeconds,
            RequiredKioskVersion: _kioskSecurityOptions.TicketBuild(request.KioskVersion),
            ExamConfigVersion: TicketConfiguration.Version(ticket, fallbackCourseStructure),
            RecoveryMode: workstationRecoveryMode,
            FrozenRemainingSeconds: workstationFrozenRemainingSeconds,
            FrozenRemainingSlotSeconds: workstationFrozenRemainingSlotSeconds,
            ShiftEndTimeUtc: workstationShiftEndTimeUtc,
            StorageNamespace: TicketConfiguration.StorageNamespace(ticket),
            CheckedInAt: TicketConfiguration.AttendanceTime(ticket)));
    }
}
