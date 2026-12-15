# Fijada por digest (índice multiplataforma de Docker Hub, Debian 13 «trixie», Python
# 3.12.16, 24 nov 2026). Para actualizarla: tomar el `docker-content-digest` nuevo de
# la etiqueta 3.12-slim y correr la suite antes de publicar.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1
ENV FINANZAS_HOST=0.0.0.0
ENV FINANZAS_PUERTO=8080

WORKDIR /srv

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/
COPY certificados/ ./certificados/

# Con USER sin privilegios no se puede escribir bytecode al arrancar: se deja listo aquí.
RUN python -m compileall -q /srv/app

RUN useradd --system --no-create-home --uid 10001 finanzas
USER finanzas

EXPOSE 8080

# Forma de lista: sin shell intermedio, uvicorn es el PID 1 y recibe SIGTERM.
CMD ["python", "-m", "app"]
