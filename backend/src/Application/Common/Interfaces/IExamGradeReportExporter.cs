using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Common.Interfaces;

public interface IExamGradeReportExporter
{
    byte[] ExportExcel(ExamShiftGradeReport report);

    byte[] ExportSessionExcel(OfficialExamSessionGradeReport report) =>
        throw new NotSupportedException("Session Excel export is not supported by this exporter.");

    byte[] ExportPdf(ExamShiftGradeReport report);
}
