"""Pruebas de exportación de movimientos."""

from __future__ import annotations

import io
import zipfile
from datetime import date, datetime

from pruebas.conftest import ENCABEZADO_USUARIO


def _registrar_gasto(cliente, descripcion: str = "Comercio Ejemplo") -> None:
    cliente.post(
        "/api/gastos",
        json={
            "fecha": "2026-03-10",
            "descripcion": descripcion,
            "monto_centavos": 123_456,
            "metodo_pago": "efectivo",
        },
    )


def _registrar_credito(cliente, **cambios) -> dict:
    """Crédito automotriz ficticio: $280,000.00 en 48 mensualidades al 13.5 %."""
    datos = {
        "descripcion": "Automóvil (ejemplo)",
        "tipo": "automotriz",
        "institucion": "Financiera Ficticia",
        "monto_original_centavos": 28_000_000,
        "num_pagos": 48,
        "pago_centavos": 758_137,
        "tasa_anual_bps": 1_350,
        "periodicidad": "mensual",
        "fecha_primer_pago": "2026-09-10",
        "dia_pago_1": 10,
        "forma_pago": "debito",
    }
    datos.update(cambios)
    respuesta = cliente.post("/api/creditos", json=datos)
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


class TestExportacion:
    def test_el_orden_dentro_de_un_dia_no_depende_de_la_base(self, cliente):
        # Sin desempate, cada base devolvía los movimientos del mismo día en su propio
        # orden y el CSV de SQLite no coincidía con el de Postgres.
        for descripcion in ("Zeta Ejemplo", "Alfa Ejemplo", "Media Ejemplo"):
            _registrar_gasto(cliente, descripcion)
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-03-01", "hasta": "2026-03-31", "formato": "csv"},
        )
        texto = respuesta.content.decode("utf-8-sig")
        posiciones = [texto.index(d) for d in ("Alfa Ejemplo", "Media Ejemplo", "Zeta Ejemplo")]
        assert posiciones == sorted(posiciones)

    def test_exportar_csv(self, cliente):
        _registrar_gasto(cliente)
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-03-01", "hasta": "2026-03-31", "formato": "csv"},
        )

        assert respuesta.status_code == 200
        assert "text/csv" in respuesta.headers["content-type"]
        assert "movimientos_20260301_20260331.csv" in respuesta.headers[
            "content-disposition"
        ]

        texto = respuesta.content.decode("utf-8-sig")
        assert "Descripción" in texto
        assert "Comercio Ejemplo" in texto
        assert "-1234.56" in texto

    def test_el_csv_neutraliza_las_formulas(self, cliente):
        # Una descripción que empieza con "=" no debe ejecutarse al abrir en Excel.
        _registrar_gasto(cliente, "=1+1")
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-03-01", "hasta": "2026-03-31", "formato": "csv"},
        )
        texto = respuesta.content.decode("utf-8-sig")
        assert "'=1+1" in texto

    def test_exportar_excel(self, cliente):
        _registrar_gasto(cliente)
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-03-01", "hasta": "2026-03-31", "formato": "xlsx"},
        )

        assert respuesta.status_code == 200
        # Un .xlsx es un contenedor zip: si abre, el archivo es válido.
        with zipfile.ZipFile(io.BytesIO(respuesta.content)) as libro:
            assert "xl/workbook.xml" in libro.namelist()

    def test_el_csv_incluye_los_pagos_de_credito(self, cliente):
        _registrar_credito(cliente)
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-09-01", "hasta": "2026-09-30", "formato": "csv"},
        )

        texto = respuesta.content.decode("utf-8-sig")
        assert "Pago de crédito" in texto
        assert "Automóvil (ejemplo) — 1 de 48" in texto
        # El pago sale como negativo, igual que las mensualidades MSI.
        assert "-7581.37" in texto

    def test_el_csv_incluye_los_abonos_a_capital(self, cliente):
        credito = _registrar_credito(cliente, forma_pago="descuento_nomina")
        abonado = cliente.post(
            f"/api/creditos/{credito['id']}/abonos",
            params={"hoy": "2026-09-05"},
            json={"monto_centavos": 1_234_567, "modo": "reducir_plazo", "fecha": "2026-09-05"},
        )
        assert abonado.status_code == 200, abonado.text
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-09-01", "hasta": "2026-09-30", "formato": "csv"},
        )

        texto = respuesta.content.decode("utf-8-sig")
        renglon = next(r for r in texto.splitlines() if r.startswith("05/09/2026"))
        assert renglon.startswith("05/09/2026,Abono a capital,Automóvil (ejemplo),-12345.67,abono")
        assert "(descuento de nómina)" not in renglon
        fuera = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-10-01", "hasta": "2026-10-31", "formato": "csv"},
        )
        assert "Abono a capital" not in fuera.content.decode("utf-8-sig")

    def test_el_csv_marca_los_pagos_descontados_de_nomina(self, cliente):
        # Se incluyen aunque no cuenten como gasto del mes: la exportación es un
        # registro de movimientos. La marca permite excluirlos al cuadrar en Excel.
        _registrar_credito(
            cliente,
            descripcion="Crédito de nómina (ejemplo)",
            tipo="nomina",
            forma_pago="descuento_nomina",
            monto_original_centavos=5_000_000,
            num_pagos=24,
            pago_centavos=250_000,
            tasa_anual_bps=None,
            periodicidad="quincenal",
            fecha_primer_pago="2026-01-15",
            dia_pago_1=15,
            dia_pago_2=31,
        )
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-01-01", "hasta": "2026-01-31", "formato": "csv"},
        )

        texto = respuesta.content.decode("utf-8-sig")
        assert texto.count("Pago de crédito") == 2
        assert "(descuento de nómina)" in texto
        assert "descuento_nomina" in texto

    def test_rango_de_fechas_invertido_es_rechazado(self, cliente):
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-03-31", "hasta": "2026-03-01", "formato": "csv"},
        )
        assert respuesta.status_code == 400

    def test_formato_desconocido_es_rechazado(self, cliente):
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-03-01", "hasta": "2026-03-31", "formato": "pdf"},
        )
        assert respuesta.status_code == 422


# ------------------------------------------------------------ «Descargar mis datos»


def _tablas_de_la_copia() -> tuple[str, ...]:
    """Las tablas que respalda y restaura el script de copia: la vigilancia contra desvíos."""
    import importlib.util
    from pathlib import Path

    ruta = Path(__file__).resolve().parents[2] / "scripts" / "copia_de_datos.py"
    especificacion = importlib.util.spec_from_file_location("copia_de_datos_exportacion", ruta)
    modulo = importlib.util.module_from_spec(especificacion)
    especificacion.loader.exec_module(modulo)
    return modulo.TABLAS_DE_RESTAURACION


def _descargar_mis_datos(cliente):
    respuesta = cliente.get("/api/exportar/mis-datos")
    assert respuesta.status_code == 200, respuesta.text
    return respuesta


def _hay_usuario_id(valor) -> bool:
    if isinstance(valor, dict):
        return "usuario_id" in valor or any(_hay_usuario_id(v) for v in valor.values())
    if isinstance(valor, list):
        return any(_hay_usuario_id(v) for v in valor)
    return False


class TestMisDatos:
    def test_mis_datos_trae_las_21_tablas(self, cliente):
        respuesta = _descargar_mis_datos(cliente)
        cuerpo = respuesta.json()

        assert "application/json" in respuesta.headers["content-type"]
        assert cuerpo["version"] == 1
        assert set(cuerpo["tablas"]) == set(_tablas_de_la_copia())
        assert len(cuerpo["tablas"]) == 21
        assert all(isinstance(filas, list) for filas in cuerpo["tablas"].values())

    def test_mis_datos_nombra_el_archivo_con_la_fecha(self, cliente):
        respuesta = _descargar_mis_datos(cliente)
        cuerpo = respuesta.json()

        assert (
            respuesta.headers["content-disposition"]
            == f'attachment; filename="control-gastos-{cuerpo["generado_el"]}.json"'
        )

    def test_mis_datos_no_trae_filas_de_otro_usuario(self, cliente, cliente_b):
        _registrar_gasto(cliente, "Supermercado Ejemplo")
        _registrar_gasto(cliente_b, "Supermercado Ejemplo B")

        cuerpo = _descargar_mis_datos(cliente).json()

        descripciones = [g["descripcion"] for g in cuerpo["tablas"]["gastos"]]
        assert descripciones == ["Supermercado Ejemplo"]
        assert not _hay_usuario_id(cuerpo)

        cuerpo_b = _descargar_mis_datos(cliente_b).json()
        assert [g["descripcion"] for g in cuerpo_b["tablas"]["gastos"]] == [
            "Supermercado Ejemplo B"
        ]

    def test_mis_datos_incluye_las_tablas_de_asociacion(self, cliente, etiqueta_despensa):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Supermercado Ejemplo",
                "monto_centavos": 5_000,
                "metodo_pago": "efectivo",
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )

        cuerpo = _descargar_mis_datos(cliente).json()

        assert [f["etiqueta_id"] for f in cuerpo["tablas"]["gasto_etiqueta"]] == [
            etiqueta_despensa["id"]
        ]

    def test_mis_datos_montos_enteros_y_fechas_iso(self, cliente):
        _registrar_gasto(cliente)

        cuerpo = _descargar_mis_datos(cliente).json()

        gasto = cuerpo["tablas"]["gastos"][0]
        assert gasto["monto_centavos"] == 123_456
        assert isinstance(gasto["monto_centavos"], int)
        assert gasto["fecha"] == "2026-03-10"
        # Marca de auditoría: ISO 8601 con zona, no un número ni un texto ambiguo.
        creada = datetime.fromisoformat(gasto["creada_en"])
        assert creada.tzinfo is not None
        assert date.fromisoformat(cuerpo["generado_el"])

    def test_mis_datos_sin_sesion_401(self, cliente):
        respuesta = cliente.get("/api/exportar/mis-datos", headers={ENCABEZADO_USUARIO: ""})
        assert respuesta.status_code == 401
