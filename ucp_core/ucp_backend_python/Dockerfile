FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080

RUN pip install --no-cache-dir fastapi uvicorn[standard] pydantic cryptography ucp-sdk || \
    pip install --no-cache-dir fastapi uvicorn[standard] pydantic cryptography

COPY ap2_crypto.py main.py ./

USER nobody
EXPOSE 8080

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080"]
