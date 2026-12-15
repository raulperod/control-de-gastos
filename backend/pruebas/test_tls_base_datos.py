"""Toda conexión a una base remota verifica el certificado de Supabase.

Sin esto psycopg usa ``sslmode=prefer``: cifra si puede, no verifica a quién le habla y
acepta bajar a texto plano. No se conecta a nada: se revisa lo que recibiría psycopg.
"""

from __future__ import annotations

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes

from app import base_datos, config

REMOTA = "postgresql+psycopg://api_finanzas:ficticia@aws-1-ejemplo.pooler.supabase.com:6543/postgres"

# Huella SHA-256 de «Supabase Root 2021 CA», vigente hasta abril de 2031.
HUELLA_RAIZ_SUPABASE = "807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa"


@pytest.mark.parametrize(
    "url",
    [
        "postgresql+psycopg://api_finanzas:ficticia@127.0.0.1:55322/postgres",
        "postgresql+psycopg://api_finanzas:ficticia@localhost:55322/postgres",
        "postgresql+psycopg://api_finanzas:ficticia@[::1]:55322/postgres",
        "postgresql+psycopg://api_finanzas:ficticia@host.docker.internal:55322/postgres",
    ],
)
def test_la_base_local_no_exige_tls(url):
    assert base_datos.ajustes_tls(url) == {}


@pytest.mark.parametrize(
    "url",
    [
        # libpq toma el `host` del query aunque la cadena diga localhost.
        "postgresql+psycopg://u:ficticia@localhost/postgres?host=remoto.ejemplo",
        "postgresql+psycopg://u:ficticia@/postgres?host=remoto.ejemplo",
        "postgresql+psycopg://u:ficticia@localhost/postgres?hostaddr=192.0.2.10",
        "postgresql+psycopg://u:ficticia@localhost,remoto.ejemplo/postgres",
        "postgresql+psycopg://u:ficticia@localhost/postgres?service=ficticio",
        "postgresql://u:ficticia@remoto.ejemplo:5432/postgres",
        "host=remoto.ejemplo dbname=postgres",
    ],
)
def test_un_host_remoto_escondido_tambien_exige_tls(url):
    assert base_datos.ajustes_tls(url)["sslmode"] == "verify-full"


def test_el_nombre_local_no_distingue_mayusculas():
    assert base_datos.ajustes_tls("postgresql://u:ficticia@LocalHost:55322/postgres") == {}


def test_una_cadena_ilegible_no_se_conecta():
    with pytest.raises(RuntimeError, match="formato"):
        base_datos.ajustes_tls("postgresql://u:ficticia@localhost/postgres?no_existe=1")


def test_la_base_remota_exige_verificar_el_certificado():
    ajustes = base_datos.ajustes_tls(REMOTA)
    assert ajustes == {
        "sslmode": "verify-full",
        "sslrootcert": str(config.CERTIFICADO_BASE_DATOS),
    }


def test_un_sslmode_debil_en_la_cadena_no_gana(monkeypatch):
    recibido = {}

    def create_engine_falso(url, **opciones):
        recibido.update(opciones)
        raise RuntimeError("alto")

    monkeypatch.setattr(base_datos, "create_engine", create_engine_falso)
    with pytest.raises(RuntimeError, match="alto"):
        base_datos.crear_motor(REMOTA + "?sslmode=disable")
    # Los argumentos de conexión pisan los de la cadena al llegar a psycopg.
    assert recibido["connect_args"]["sslmode"] == "verify-full"
    assert recibido["connect_args"]["sslrootcert"] == str(config.CERTIFICADO_BASE_DATOS)
    assert recibido["connect_args"]["tcp_user_timeout"] == 5000


def test_sin_el_certificado_no_se_conecta(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "CERTIFICADO_BASE_DATOS", tmp_path / "no-existe.crt")
    with pytest.raises(RuntimeError, match="certificado"):
        base_datos.ajustes_tls(REMOTA)


def test_el_certificado_versionado_es_la_raiz_de_supabase():
    certificado = x509.load_pem_x509_certificate(config.CERTIFICADO_BASE_DATOS.read_bytes())
    assert certificado.fingerprint(hashes.SHA256()).hex() == HUELLA_RAIZ_SUPABASE
