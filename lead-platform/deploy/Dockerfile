FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY backend ./backend
COPY web ./web
USER 10001:10001
CMD ["python", "-m", "backend.server"]
