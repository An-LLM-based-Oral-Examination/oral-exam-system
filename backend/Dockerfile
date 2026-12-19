# ==============================================================================
# Stage 1: Build & Publish (.NET 8 SDK Debian Bookworm)
# ==============================================================================
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

# Sao chép 4 tệp .csproj của tầng runtime để tối ưu hóa Docker layer caching
COPY src/Domain/Domain.csproj src/Domain/
COPY src/Application/Application.csproj src/Application/
COPY src/Infrastructure/Infrastructure.csproj src/Infrastructure/
COPY src/API/API.csproj src/API/

# Khôi phục dependencies cho API project
RUN dotnet restore src/API/API.csproj

# Sao chép toàn bộ mã nguồn src/ và biên dịch release
COPY src/ src/
WORKDIR /src/src/API
RUN dotnet publish API.csproj -c Release -o /app/publish --no-restore /p:UseAppHost=false \
    && rm -rf /app/publish/runtimes/win* /app/publish/runtimes/osx* /app/publish/runtimes/android* /app/publish/runtimes/ios* /app/publish/runtimes/linux-arm*

# ==============================================================================
# Stage 2: Runtime Environment (.NET 8 ASP.NET Debian Bookworm — glibc + ffmpeg)
# ==============================================================================
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app

# Tạo non-root user appuser (UID 10001) bảo mật theo chuẩn CIS Benchmark (Debian syntax)
RUN groupadd -g 10001 -r appgroup && useradd -u 10001 -r -g appgroup -s /usr/sbin/nologin appuser

# Cài đặt gói glibc/ICU (tiếng Việt), font QuestPDF, OpenSSL 3 + ALSA (Azure Speech SDK), ffmpeg (webm -> WAV 16kHz PCM) và wget (HEALTHCHECK)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libicu72 \
    tzdata \
    fontconfig \
    fonts-dejavu-core \
    fonts-noto-core \
    libssl3 \
    libasound2 \
    ffmpeg \
    wget \
    && rm -rf /var/lib/apt/lists/* \
    && fc-cache -f

# Sao chép build artifacts từ build stage và gán quyền cho appuser
COPY --from=build --chown=appuser:appgroup /app/publish .

# Đảm bảo thư mục lưu ảnh câu hỏi đính kèm (MF-03) có quyền ghi cho non-root appuser
RUN mkdir -p /app/wwwroot/uploads/questions && chown -R appuser:appgroup /app

# Cấu hình biến môi trường và cổng 5000 chuẩn Capstone Invariant
ENV ASPNETCORE_HTTP_PORTS=5000 \
    ASPNETCORE_ENVIRONMENT=Production \
    DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=false

USER appuser
EXPOSE 5000

# Healthcheck endpoint kiểm tra /health định kỳ qua wget
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://localhost:5000/health || exit 1

ENTRYPOINT ["dotnet", "OralExamination.API.dll"]
