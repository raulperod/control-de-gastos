"""Comparación de la app local con la de producción. Sin red: los ``obtener`` son falsos."""

from __future__ import annotations

import importlib.util
import io
import sys
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]
_especificacion = importlib.util.spec_from_file_location(
    "comparar_migracion", RAIZ / "scripts" / "comparar_migracion.py"
)
comparar = importlib.util.module_from_spec(_especificacion)
sys.modules["comparar_migracion"] = comparar
_especificacion.loader.exec_module(comparar)

CONTRASENA = "clave-ficticia-9876"
TOKEN = "token-ficticio-abc"


def test_iguales_no_dan_diferencias():
    a = {"tarjetas": [{"id": 1, "saldo_centavos": 120000}], "total": 3, "nota": None}
    b = {"tarjetas": [{"id": 1, "saldo_centavos": 120000}], "total": 3, "nota": None}
    assert comparar.diferencias(a, b) == []


def test_un_centavo_de_diferencia_se_reporta_con_su_ruta():
    a = {"tarjetas": [{"saldo_centavos": 1}, {"saldo_centavos": 2}, {"saldo_centavos": 120000}]}
    b = {"tarjetas": [{"saldo_centavos": 1}, {"saldo_centavos": 2}, {"saldo_centavos": 119999}]}
    assert comparar.diferencias(a, b) == ["tarjetas[2].saldo_centavos: 120000 ≠ 119999"]


def test_las_marcas_de_auditoria_se_ignoran():
    a = {"x": {"creada_en": "2026-01-01T10:00:00", "n": 1}, "lista": [{"actualizada_en": "a"}]}
    b = {"x": {"creada_en": "2026-02-02T11:00:00", "n": 1}, "lista": [{"actualizada_en": "b"}]}
    assert comparar.diferencias(a, b) == []


def test_una_clave_que_falta_se_reporta_en_ambos_sentidos():
    assert comparar.diferencias({"a": 1, "b": 2}, {"a": 1}) == ["b: falta en la app nueva"]
    assert comparar.diferencias({"a": 1}, {"a": 1, "c": 3}) == ["c: falta en la app vieja"]


def test_listas_de_distinta_longitud_y_tipos_distintos():
    assert comparar.diferencias([1, 2], [1]) == ["[1]: falta en la app nueva"]
    assert comparar.diferencias({"a": [1]}, {"a": {"x": 1}}) == ["a: tipo distinto (list ≠ dict)"]


def test_entero_y_flotante_iguales_en_valor_no_difieren():
    assert comparar.diferencias({"n": 5}, {"n": 5.0}) == []
    assert comparar.diferencias({"n": True}, {"n": 1}) != []


def test_las_listas_con_id_se_emparejan_por_id_y_no_por_posicion():
    a = [{"id": 1, "alias": "Banco Ficticio", "saldo_centavos": 5}, {"id": 2, "alias": "Banco Ejemplo", "saldo_centavos": 7}]
    b = [{"id": 2, "alias": "Banco Ejemplo", "saldo_centavos": 7}, {"id": 1, "alias": "Banco Ficticio", "saldo_centavos": 5}]
    assert comparar.diferencias({"tarjetas": a}, {"tarjetas": b}) == []


def test_un_id_que_solo_esta_de_un_lado_se_reporta_por_id():
    a = [{"id": 1}, {"id": 7}]
    b = [{"id": 1}, {"id": 9}]
    assert comparar.diferencias(a, b, "tarjetas") == [
        "tarjetas[id=7]: falta en la app nueva",
        "tarjetas[id=9]: falta en la app vieja",
    ]


def test_un_centavo_cambiado_en_un_elemento_emparejado_se_reporta_con_su_ruta():
    a = [{"id": 1, "saldo_centavos": 5}, {"id": 2, "saldo_centavos": 120000}]
    b = [{"id": 2, "saldo_centavos": 119999}, {"id": 1, "saldo_centavos": 5}]
    assert comparar.diferencias({"t": a}, {"t": b}) == ["t[id=2].saldo_centavos: 120000 ≠ 119999"]


def test_las_listas_sin_id_siguen_comparandose_por_posicion():
    assert comparar.diferencias([{"x": 1}, {"x": 2}], [{"x": 2}, {"x": 1}]) == ["[0].x: 1 ≠ 2", "[1].x: 2 ≠ 1"]
    assert comparar.diferencias([{"id": 1}, {"id": 1}], [{"id": 1}, {"id": 1}]) == []


def test_las_rutas_incluyen_la_configuracion():
    assert "/api/configuracion" in comparar.rutas_a_comparar(_falso(), "2026-01", "2026-01", "2026-01-15")


def test_calentar_reintenta_hasta_que_la_app_nueva_responde():
    intentos, esperas = [], []

    def obtener(ruta):
        intentos.append(ruta)
        if len(intentos) < 3:
            raise comparar.ErrorDePeticion("HTTP 503")
        return {"estado": "ok"}

    comparar.calentar(obtener, dormir=esperas.append)
    assert intentos == ["/api/estado"] * 3 and esperas == [10, 10]


def test_calentar_sin_exito_da_error_en_espanol():
    def obtener(ruta):
        raise comparar.ErrorDePeticion("HTTP 503")

    esperas = []
    with pytest.raises(comparar.ErrorDelScript, match="no despertó"):
        comparar.calentar(obtener, dormir=esperas.append)
    assert len(esperas) == 5


def test_calentar_sin_exito_dice_el_ultimo_error():
    def obtener(ruta):
        raise comparar.ErrorDePeticion("HTTP 403")

    with pytest.raises(comparar.ErrorDelScript, match="HTTP 403"):
        comparar.calentar(obtener, dormir=lambda _: None)


def test_main_sale_con_1_si_la_app_nueva_no_despierta(entorno, monkeypatch, capsys):
    def muerta(ruta):
        raise comparar.ErrorDePeticion("HTTP 503")

    _inyectar(monkeypatch, _falso(), muerta)
    assert comparar.main(ARGS, raiz=entorno, dormir=lambda s: None) == 1
    assert "no despertó" in capsys.readouterr().err


def _falso(tarjetas=2):
    def obtener(ruta: str):
        sin_consulta = ruta.split("?")[0]
        if sin_consulta == "/api/tarjetas":
            return [{"id": i} for i in range(1, tarjetas + 1)]
        if sin_consulta == "/api/creditos":
            return [{"id": 7}]
        if sin_consulta == "/api/msi":
            return [{"id": 9}]
        if sin_consulta == "/api/ahorro":
            return {"cajas": [{"id": 4}]}
        if sin_consulta == "/api/exportar/movimientos":
            return b"fecha,monto\n"
        return {}

    return obtener


def test_las_rutas_incluyen_cada_mes_y_cada_tarjeta():
    rutas = comparar.rutas_a_comparar(_falso(), "2026-01", "2026-03", "2026-03-15")
    paneles = [r for r in rutas if r.startswith("/api/dashboard?")]
    assert len(paneles) == 3
    assert "/api/dashboard?anio=2026&mes=2&hoy=2026-03-15" in paneles
    assert "/api/tarjetas/1/resumen?hoy=2026-03-15" in rutas
    assert "/api/tarjetas/2/resumen?hoy=2026-03-15" in rutas
    assert "/api/tarjetas/2/pagos" in rutas
    assert "/api/creditos/7?hoy=2026-03-15" in rutas
    assert "/api/msi/9" in rutas
    assert "/api/ahorro/4/generado?hasta=2026-03-15" in rutas
    assert "/api/presupuestos?anio=2026&mes=3" in rutas
    assert "/api/dashboard/gasto-del-mes?anio=2026&mes=1&hoy=2026-03-15" in rutas
    assert "/api/dashboard/ingresos-del-mes?anio=2026&mes=1&hoy=2026-03-15" in rutas
    assert "/api/recurrentes/pendientes?hoy=2026-03-15" in rutas
    assert "/api/exportar/movimientos?desde=2026-01-01&hasta=2026-03-31&formato=csv" in rutas
    assert len(rutas) == len(set(rutas))
    assert "/api/creditos/proyeccion?meses=60&hoy=2026-03-15" in rutas
    assert "/api/msi/proyeccion?meses=60&hoy=2026-03-15" in rutas
    assert "/api/presupuestos/historico?anio=2026&mes=3&meses=12" in rutas
    assert "/api/recurrentes/comprometido?anio=2026&mes=2" in rutas


def test_un_catalogo_que_no_es_json_en_la_app_vieja_da_error_claro():
    def html(ruta):
        return b"<html></html>"

    with pytest.raises(comparar.ErrorDelScript, match="no devolvió JSON"):
        comparar.rutas_a_comparar(html, "2026-01", "2026-01", "2026-01-15")


def test_el_rango_cruza_el_anio_y_febrero_bisiesto():
    rutas = comparar.rutas_a_comparar(_falso(0), "2027-12", "2028-02", "2028-02-10")
    assert [r for r in rutas if r.startswith("/api/presupuestos?")] == [
        "/api/presupuestos?anio=2027&mes=12",
        "/api/presupuestos?anio=2028&mes=1",
        "/api/presupuestos?anio=2028&mes=2",
    ]
    assert "/api/exportar/movimientos?desde=2027-12-01&hasta=2028-02-29&formato=csv" in rutas


def test_el_csv_se_compara_byte_a_byte_sin_volcar_contenido():
    assert comparar.diferencias(b"a,b\n1,2\n", b"a,b\n1,2\n") == []
    assert comparar.diferencias(b"a,b\n1,2\n", b"a,b\n1,3\n", "csv") == ["csv: difiere desde la línea 2"]
    assert comparar.diferencias(b"a\n", b"a\nb\n", "csv") == ["csv: difiere desde la línea 2"]


@pytest.fixture
def entorno(tmp_path, monkeypatch):
    (tmp_path / "frontend").mkdir()
    (tmp_path / "frontend" / ".env.produccion.local").write_text(
        "# c\nVITE_SUPABASE_URL=https://ejemplo-ficticio.supabase.co/\nVITE_SUPABASE_PUBLISHABLE_KEY=llave\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("FINANZAS_CORREO", "dueno@ejemplo.test")
    monkeypatch.setenv("FINANZAS_CONTRASENA", CONTRASENA)
    monkeypatch.setattr(comparar, "iniciar_sesion", lambda *a: TOKEN)
    return tmp_path


ARGS = [
    "--vieja", "http://127.0.0.1:8799", "--nueva", "https://app.ejemplo.test",
    "--desde", "2026-01", "--hasta", "2026-02", "--hoy", "2026-02-15",
]


def _inyectar(monkeypatch, vieja, nueva):
    monkeypatch.setattr(comparar, "crear_obtener", lambda base, token=None: nueva if token else vieja)


def test_main_no_se_cae_en_una_consola_cp1252(entorno, monkeypatch):
    # Con la salida redirigida a un archivo, Python en Windows escribe en cp1252, que no tiene «≠».
    def con_total(valor):
        def obtener(ruta):
            if ruta.startswith("/api/presupuestos?anio=2026&mes=2"):
                return {"total_centavos": valor}
            return _falso()(ruta)

        return obtener

    _inyectar(monkeypatch, con_total(100), con_total(99))
    crudo = io.BytesIO()
    monkeypatch.setattr(sys, "stdout", io.TextIOWrapper(crudo, encoding="cp1252"))
    assert comparar.main(ARGS, raiz=entorno) == 1
    sys.stdout.flush()
    assert "total_centavos: 100" in crudo.getvalue().decode("cp1252")


def test_main_devuelve_0_si_no_hay_diferencias_y_1_si_las_hay(entorno, monkeypatch, capsys):
    base = _falso()
    _inyectar(monkeypatch, base, base)
    assert comparar.main(ARGS, raiz=entorno) == 0
    assert "0 difieren" in capsys.readouterr().out

    def con_total(valor):
        def obtener(ruta):
            if ruta.startswith("/api/presupuestos?anio=2026&mes=2"):
                return {"total_centavos": valor}
            return base(ruta)

        return obtener

    _inyectar(monkeypatch, con_total(100), con_total(99))
    assert comparar.main(ARGS, raiz=entorno) == 1
    salida = capsys.readouterr().out
    assert "total_centavos: 100 ≠ 99" in salida
    assert "1 difieren" in salida


def test_main_limita_las_diferencias_impresas_por_ruta(entorno, monkeypatch, capsys):
    base = _falso()

    def con_lista(inicio):
        def obtener(ruta):
            if ruta.startswith("/api/presupuestos?anio=2026&mes=1"):
                return {"v": list(range(inicio, inicio + 50))}
            return base(ruta)

        return obtener

    _inyectar(monkeypatch, con_lista(0), con_lista(1))
    assert comparar.main(ARGS, raiz=entorno) == 1
    salida = capsys.readouterr().out
    assert salida.count("v[") == comparar.MAXIMO_POR_RUTA
    assert "y 30 más" in salida


def test_una_ruta_que_falla_solo_en_una_app_es_diferencia(entorno, monkeypatch, capsys):
    base = _falso()

    def rota(ruta):
        if ruta.startswith("/api/msi/9"):
            raise comparar.ErrorDePeticion("HTTP 500")
        return base(ruta)

    _inyectar(monkeypatch, base, rota)
    assert comparar.main(ARGS, raiz=entorno) == 1
    assert "HTTP 500" in capsys.readouterr().out


def test_nunca_imprime_la_contrasena_ni_el_token(entorno, monkeypatch, capsys):
    base = _falso()
    _inyectar(monkeypatch, base, base)
    comparar.main(ARGS, raiz=entorno)

    def falla(*args):
        raise comparar.ErrorDelScript("No se pudo iniciar sesión (HTTP 400).")

    monkeypatch.setattr(comparar, "iniciar_sesion", falla)
    assert comparar.main(ARGS, raiz=entorno) == 1
    capturado = capsys.readouterr()
    todo = capturado.out + capturado.err
    assert CONTRASENA not in todo
    assert TOKEN not in todo


def test_sin_archivo_de_entorno_da_error_claro(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("FINANZAS_CORREO", "x@ejemplo.test")
    monkeypatch.setenv("FINANZAS_CONTRASENA", CONTRASENA)
    assert comparar.main(ARGS, raiz=tmp_path) == 1
    assert ".env.produccion.local" in capsys.readouterr().err


def test_sin_credenciales_da_error_claro(entorno, monkeypatch, capsys):
    monkeypatch.delenv("FINANZAS_CONTRASENA")
    assert comparar.main(ARGS, raiz=entorno) == 1
    assert "FINANZAS_CONTRASENA" in capsys.readouterr().err


def test_una_ruta_que_falla_igual_en_ambas_apps_no_se_da_por_buena(entorno, monkeypatch, capsys):
    base = _falso()

    def rota(ruta):
        if ruta.startswith("/api/msi/9"):
            raise comparar.ErrorDePeticion("HTTP 500")
        return base(ruta)

    _inyectar(monkeypatch, rota, rota)
    assert comparar.main(ARGS, raiz=entorno) == 1
    assert "falló igual en ambas apps (HTTP 500); no se pudo comparar" in capsys.readouterr().out


def test_una_ruta_de_api_que_no_es_json_es_diferencia_aunque_sea_igual(entorno, monkeypatch, capsys):
    base = _falso()

    def html(ruta):
        if ruta.startswith("/api/msi/9"):
            return b"<html>index</html>"
        return base(ruta)

    _inyectar(monkeypatch, html, html)
    assert comparar.main(ARGS, raiz=entorno) == 1
    assert "no devolvió JSON" in capsys.readouterr().out


def test_la_exportacion_que_devuelve_json_es_diferencia(entorno, monkeypatch, capsys):
    base = _falso()

    def json_en_exportacion(ruta):
        if ruta.startswith("/api/exportar/"):
            return {"detalle": "error"}
        return base(ruta)

    _inyectar(monkeypatch, json_en_exportacion, json_en_exportacion)
    assert comparar.main(ARGS, raiz=entorno) == 1
    assert "no devolvió un archivo CSV" in capsys.readouterr().out


def test_las_redirecciones_no_se_siguen_ni_reenvian_el_token():
    import http.server
    import threading

    recibidas = []

    class Manejador(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            recibidas.append((self.path, self.headers.get("Authorization")))
            if self.path == "/api/x":
                self.send_response(302)
                self.send_header("Location", "/otra")
                self.end_headers()
            else:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b"{}")

        def log_message(self, *args):
            pass

    servidor = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Manejador)
    hilo = threading.Thread(target=servidor.serve_forever, daemon=True)
    hilo.start()
    try:
        obtener = comparar.crear_obtener(f"http://127.0.0.1:{servidor.server_port}", TOKEN)
        with pytest.raises(comparar.ErrorDePeticion, match="HTTP 302"):
            obtener("/api/x")
    finally:
        servidor.shutdown()
        servidor.server_close()
    assert [ruta for ruta, _ in recibidas] == ["/api/x"]


def test_las_peticiones_no_se_presentan_como_python_urllib(monkeypatch):
    # La protección de navegadores de Cloudflare responde 403 (error 1010) a «Python-urllib».
    vistas = []

    def abrir(peticion):
        vistas.append(peticion.get_header("User-agent"))
        return b"{}", "application/json"

    monkeypatch.setattr(comparar, "_abrir", abrir)
    comparar.crear_obtener("https://app.ejemplo.test", TOKEN)("/api/x")
    comparar.crear_obtener("http://127.0.0.1:8799")("/api/x")
    assert vistas == [comparar.AGENTE, comparar.AGENTE]
    assert comparar.AGENTE.startswith("comparar-migracion/")


def test_una_respuesta_cortada_es_error_de_peticion(monkeypatch):
    import http.client

    def corta(peticion):
        raise http.client.IncompleteRead(b"")

    monkeypatch.setattr(comparar, "_abrir", corta)
    with pytest.raises(comparar.ErrorDePeticion):
        comparar.crear_obtener("http://127.0.0.1:1")("/api/x")
