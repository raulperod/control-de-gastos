"""Pruebas del reparto de montos entre etiquetas y del ritmo sugerido de las metas."""

from __future__ import annotations

from datetime import date

import pytest

from app.dominio.recurrencias import ReglaRecurrencia, proxima_ocurrencia
from app.servicios.comunes import repartir_entre_etiquetas
from app.servicios.servicio_metas import _meses_entre


class TestRepartirEntreEtiquetas:
    def test_reparto_exacto(self):
        assert repartir_entre_etiquetas(90_000, 3) == [30_000, 30_000, 30_000]

    def test_el_residuo_va_a_la_primera_etiqueta(self):
        assert repartir_entre_etiquetas(50_000, 3) == [16_668, 16_666, 16_666]
        assert repartir_entre_etiquetas(50_002, 3) == [16_668, 16_667, 16_667]
        assert repartir_entre_etiquetas(99_998, 3) == [33_334, 33_332, 33_332]

    def test_la_suma_siempre_es_el_monto_original(self):
        for monto in (1, 100, 50_001, 123_457, 999_999):
            for cantidad in range(1, 8):
                partes = repartir_entre_etiquetas(monto, cantidad)
                assert sum(partes) == monto
                assert len(partes) == cantidad

    def test_una_sola_etiqueta_recibe_todo(self):
        assert repartir_entre_etiquetas(123_456, 1) == [123_456]

    def test_sin_etiquetas_no_hay_reparto(self):
        assert repartir_entre_etiquetas(1_000, 0) == []


class TestProximaOcurrenciaBimestral:
    REGLA = ReglaRecurrencia(periodicidad="bimestral", dias=(10,), mes_ancla=1)

    @pytest.mark.parametrize(
        "hoy, esperada",
        [
            (date(2026, 1, 5), date(2026, 1, 10)),
            # El día de hoy no cuenta: se salta al siguiente mes con cobro.
            (date(2026, 1, 10), date(2026, 3, 10)),
            (date(2026, 2, 15), date(2026, 3, 10)),
            (date(2026, 11, 11), date(2027, 1, 10)),
        ],
    )
    def test_salta_los_meses_sin_cobro(self, hoy, esperada):
        assert proxima_ocurrencia(self.REGLA, hoy) == esperada

    def test_recorta_el_dia_a_fin_de_mes(self):
        regla = ReglaRecurrencia(periodicidad="bimestral", dias=(31,), mes_ancla=2)
        assert proxima_ocurrencia(regla, date(2026, 2, 1)) == date(2026, 2, 28)
        assert proxima_ocurrencia(regla, date(2026, 3, 1)) == date(2026, 4, 30)


class TestMesesEntre:
    def test_meses_completos(self):
        assert _meses_entre(date(2026, 1, 15), date(2026, 4, 15)) == 3

    def test_un_dia_antes_no_cuenta_el_mes(self):
        assert _meses_entre(date(2026, 1, 15), date(2026, 4, 14)) == 2

    def test_de_fin_de_mes_a_fin_de_mes_corto(self):
        # Del 31 de enero al 28 de febrero transcurrió un mes completo: el 28 es el
        # vencimiento natural del día 31 en un mes que no tiene día 31.
        assert _meses_entre(date(2026, 1, 31), date(2026, 2, 28)) == 1

    def test_de_fin_de_mes_a_fin_de_mes_largo(self):
        assert _meses_entre(date(2026, 1, 31), date(2026, 3, 31)) == 2

    def test_una_fecha_pasada_da_cero(self):
        assert _meses_entre(date(2026, 5, 1), date(2026, 1, 1)) == 0


class TestRepartoEnPresupuestos:
    def test_un_gasto_con_tres_etiquetas_reparte_su_monto_exactamente(self, cliente):
        etiquetas = cliente.get("/api/etiquetas").json()
        por_nombre = {e["nombre"]: e["id"] for e in etiquetas}
        elegidas = ["Despensa", "Hogar", "Salud"]

        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": por_nombre[nombre], "monto_centavos": 100_000}
                    for nombre in elegidas
                ],
            },
        )
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Compra mixta",
                "monto_centavos": 100_000,
                "metodo_pago": "efectivo",
                "etiquetas": [por_nombre[nombre] for nombre in elegidas],
            },
        )

        resumen = cliente.get("/api/presupuestos", params={"anio": 2026, "mes": 3}).json()
        gastado = {r["etiqueta_nombre"]: r["gastado_centavos"] for r in resumen["presupuestos"]}

        # El residuo de un centavo se asigna a la primera etiqueta por orden alfabético.
        assert gastado == {"Despensa": 33_334, "Hogar": 33_333, "Salud": 33_333}
        assert sum(gastado.values()) == 100_000


class TestRitmoSugeridoDeMetas:
    def test_calcula_el_aporte_mensual_necesario(self, cliente):
        meta = cliente.post(
            "/api/metas",
            params={"hoy": "2026-08-01"},
            json={
                "nombre": "Fondo de emergencia",
                "monto_objetivo_centavos": 10_000_000,
                "fecha_objetivo": "2027-01-31",
            },
        ).json()

        con_aportacion = cliente.post(
            f"/api/metas/{meta['id']}/aportaciones",
            params={"hoy": "2026-08-01"},
            json={"fecha": "2026-08-01", "monto_centavos": 2_500_000},
        ).json()

        assert con_aportacion["restante_centavos"] == 7_500_000
        assert con_aportacion["meses_restantes"] == 5
        assert con_aportacion["ritmo_mensual_sugerido_centavos"] == 1_500_000

    def test_redondea_hacia_arriba_para_no_quedarse_corto(self, cliente):
        meta = cliente.post(
            "/api/metas",
            params={"hoy": "2026-08-01"},
            json={
                "nombre": "Viaje",
                "monto_objetivo_centavos": 100_000,
                "fecha_objetivo": "2026-11-01",
            },
        ).json()
        # Restan 100 000 centavos en 3 meses: 33 333.33 se redondea a 33 334 para
        # que tres aportaciones alcancen el objetivo.
        assert meta["meses_restantes"] == 3
        assert meta["ritmo_mensual_sugerido_centavos"] == 33_334
        assert meta["ritmo_mensual_sugerido_centavos"] * 3 >= 100_000

    def test_sin_fecha_objetivo_no_hay_ritmo_sugerido(self, cliente):
        meta = cliente.post(
            "/api/metas",
            json={"nombre": "Ahorro libre", "monto_objetivo_centavos": 500_000},
        ).json()
        assert meta["ritmo_mensual_sugerido_centavos"] is None
        assert meta["meses_restantes"] is None

    def test_una_meta_alcanzada_no_sugiere_aportar_mas(self, cliente):
        meta = cliente.post(
            "/api/metas",
            params={"hoy": "2026-08-01"},
            json={
                "nombre": "Viaje",
                "monto_objetivo_centavos": 100_000,
                "fecha_objetivo": "2026-11-01",
            },
        ).json()
        completada = cliente.post(
            f"/api/metas/{meta['id']}/aportaciones",
            params={"hoy": "2026-08-01"},
            json={"fecha": "2026-08-01", "monto_centavos": 100_000},
        ).json()

        assert completada["estado"] == "completada"
        assert completada["ritmo_mensual_sugerido_centavos"] is None
