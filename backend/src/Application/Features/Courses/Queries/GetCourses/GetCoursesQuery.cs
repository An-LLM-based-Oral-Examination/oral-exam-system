using System;
using System.Collections.Generic;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Courses.DTOs;

namespace OralExamination.Application.Features.Courses.Queries.GetCourses;

/// <summary>
/// Query lấy danh sách toàn bộ các môn học đang kích hoạt (hoặc bao gồm cả inactive đối với Admin),
/// hỗ trợ lọc theo học kỳ thông qua bảng course_offerings.
/// </summary>
public sealed record GetCoursesQuery(bool IncludeInactive = false, Guid? SemesterId = null) : IRequest<Result<List<CourseDto>>>;
