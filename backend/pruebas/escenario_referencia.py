"""Escenario ficticio fijo para fijar las respuestas de las pantallas pesadas.

Todo entra por la API, sin azar ni reloj: dos siembras dan exactamente los mismos
datos. Los identificadores salen de ``restart identity`` en ``base_limpia``, así que
las tarjetas son siempre 1, 2, 3 y 4 y las rutas de referencia pueden nombrarlas.
"""

from __future__ import annotations

import calendar
import re
from datetime import date
from pathlib import Path

from fastapi.testclient import TestClient

HOY_REFERENCIA = date(2026, 11, 5)
DIRECTORIO = Path(__file__).parent / "referencia"
_HOY = HOY_REFERENCIA.isoformat()

# (alias, día de corte, día límite de pago, color, activa)
_TARJETAS = [
    ("Tarjeta Ficticia Cinco", 5, 25, "#2563eb", True),
    ("Tarjeta Ficticia Veinte", 20, 10, "#7d3350", True),
    ("Tarjeta Ficticia Treinta y Uno", 31, 20, "#0f766e", True),
    ("Tarjeta Ficticia Inactiva", 15, 5, "#8e8e93", False),
]

_COMERCIOS = [
    "Supermercado Ejemplo",
    "Gasolinera Ejemplo",
    "Restaurante Ejemplo",
    "Farmacia Ejemplo",
    "Papelería Ejemplo",
    "Cine Ejemplo",
    "Ferretería Ejemplo",
    "Tienda de Ropa Ejemplo",
]

RUTAS_DE_REFERENCIA = [
    f"/api/dashboard?hoy={_HOY}",
    f"/api/dashboard?hoy={_HOY}&anio=2026&mes=6",
    f"/api/dashboard/gasto-del-mes?hoy={_HOY}",
    f"/api/dashboard/gasto-del-mes?hoy={_HOY}&anio=2026&mes=8",
    f"/api/tarjetas/resumen?hoy={_HOY}",
    f"/api/tarjetas/1/resumen?hoy={_HOY}",
    f"/api/tarjetas/2/resumen?hoy={_HOY}",
    f"/api/tarjetas/3/resumen?hoy={_HOY}",
    f"/api/tarjetas/4/resumen?hoy={_HOY}",
    "/api/presupuestos?anio=2026&mes=11",
    "/api/presupuestos/historico?anio=2026&mes=11",
    f"/api/simulador?hoy={_HOY}",
]


def nombre_de_archivo(ruta: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", ruta.lower()).strip("_") + ".json"


def _exitosa(respuesta, contexto: str):
    assert respuesta.status_code in (200, 201, 204), (
        f"{contexto}: {respuesta.status_code} {respuesta.text}"
    )
    return respuesta.json() if respuesta.content else None


def _meses_de_la_ventana(meses: int) -> list[tuple[int, int]]:
    """Los ``meses`` últimos meses hasta el de ``HOY_REFERENCIA``, del más viejo al más nuevo."""
    indice = HOY_REFERENCIA.year * 12 + HOY_REFERENCIA.month - 1
    return [((i // 12), (i % 12) + 1) for i in range(indice - meses + 1, indice + 1)]


def _fecha(anio: int, mes: int, dia: int) -> date:
    return date(anio, mes, min(dia, calendar.monthrange(anio, mes)[1]))


def _desfase_de_meses(anio: int, mes: int, meses: int) -> tuple[int, int]:
    indice = anio * 12 + mes - 1 + meses
    return indice // 12, indice % 12 + 1


class _Siembra:
    def __init__(self, cliente: TestClient, meses: int) -> None:
        self.cliente = cliente
        self.meses = _meses_de_la_ventana(meses)
        self.inicio = date(self.meses[0][0], self.meses[0][1], 1)
        self.tarjetas: list[int] = []

    def _post(self, ruta: str, cuerpo: dict, contexto: str):
        return _exitosa(self.cliente.post(ruta, json=cuerpo), contexto)

    def _no_antes(self, fecha: date) -> date:
        """Lleva a la ventana lo que el escenario completo ubica antes de ella."""
        return max(fecha, self.inicio)

    def _vigente(self, fecha: date) -> bool:
        return fecha <= HOY_REFERENCIA

    # ------------------------------------------------------------------ catálogos

    def crear_tarjetas(self, ids_fijos: bool = True) -> None:
        for alias, corte, pago, color, _activa in _TARJETAS:
            tarjeta = self._post(
                "/api/tarjetas",
                {
                    "alias": alias,
                    "banco": "Banco Ficticio",
                    "dia_corte": corte,
                    "dia_limite_pago": pago,
                    "limite_credito_centavos": 8_000_000,
                    "color": color,
                },
                f"alta de {alias}",
            )
            self.tarjetas.append(tarjeta["id"])
        if ids_fijos:
            assert self.tarjetas == [1, 2, 3, 4], "las rutas de referencia suponen ids 1 a 4"
        self.etiquetas = sorted(
            e["id"] for e in _exitosa(self.cliente.get("/api/etiquetas"), "etiquetas") if e["activa"]
        )
        assert len(self.etiquetas) >= 3

    # -------------------------------------------------------------------- gastos

    def _gasto(self, fecha: date, descripcion: str, monto: int, metodo: str,
               tarjeta: int | None, etiquetas: list[int]) -> None:
        if not self._vigente(fecha) or fecha < self.inicio:
            return
        self._post(
            "/api/gastos",
            {
                "fecha": fecha.isoformat(),
                "descripcion": descripcion,
                "monto_centavos": monto,
                "metodo_pago": metodo,
                "tarjeta_id": tarjeta,
                "etiquetas": etiquetas,
            },
            f"gasto {descripcion}",
        )

    def gastos(self) -> None:
        activas = self.tarjetas[:3]
        for posicion, (anio, mes) in enumerate(self.meses):
            for i in range(34):
                dia = 1 + (i * 5 + posicion * 3) % 28
                metodo = ("efectivo", "debito", "credito", "credito")[i % 4]
                tarjeta = activas[(i // 2 + posicion) % 3] if metodo == "credito" else None
                cuantas = i % 3
                etiquetas = [
                    self.etiquetas[(i + posicion + k) % len(self.etiquetas)]
                    for k in range(cuantas)
                ]
                monto = 3_000 + (i * 7_919 + posicion * 104_729) % 250_000
                self._gasto(
                    _fecha(anio, mes, dia),
                    f"{_COMERCIOS[i % len(_COMERCIOS)]} {anio}-{mes:02d} n.{i + 1}",
                    monto, metodo, tarjeta, etiquetas,
                )
            # El día del corte y el siguiente: la regla inclusiva decide a qué corte van.
            for orden, tarjeta in enumerate(activas):
                corte = _fecha(anio, mes, _TARJETAS[orden][1])
                for desplazamiento in (0, 1):
                    self._gasto(
                        date.fromordinal(corte.toordinal() + desplazamiento),
                        f"Compra en el corte {orden + 1}{'b' if desplazamiento else 'a'} "
                        f"{anio}-{mes:02d}",
                        45_000 + orden * 1_111 + desplazamiento * 333 + posicion * 17,
                        "credito", tarjeta, [self.etiquetas[orden]],
                    )
            if posicion < 6 or len(self.meses) <= 6:
                self._gasto(
                    _fecha(anio, mes, 12),
                    f"Servicio Ejemplo tarjeta inactiva {anio}-{mes:02d}",
                    22_500 + posicion, "credito", self.tarjetas[3], [],
                )

    def desactivar_tarjeta(self) -> None:
        _exitosa(
            self.cliente.put(f"/api/tarjetas/{self.tarjetas[3]}", json={"activa": False}),
            "desactivar tarjeta",
        )

    # ----------------------------------------------------------------------- MSI

    def msi(self) -> None:
        compras = [
            # (tarjeta, descripción, total, meses, fecha base). El primero deja residuo; la Lavadora nace con dos pagadas sin pago ligado.
            (self.tarjetas[0], "Refrigerador Ejemplo", 1_000_003, 12, date(2026, 3, 10)),
            (self.tarjetas[1], "Televisión Ejemplo", 600_000, 6, date(2026, 8, 15)),
            (self.tarjetas[2], "Laptop Ejemplo", 2_400_000, 18, date(2026, 1, 21)),
            (self.tarjetas[1], "Lavadora Ejemplo", 480_000, 6, date(2026, 5, 12)),
        ]
        for tarjeta, descripcion, total, plazo, base in compras:
            ya_pagadas = 2 if descripcion == "Lavadora Ejemplo" else 0
            self._post(
                "/api/msi",
                {
                    "tarjeta_id": tarjeta,
                    "descripcion": descripcion,
                    "monto_total_centavos": total,
                    "num_meses": plazo,
                    "fecha_compra": self._no_antes(base).isoformat(),
                    "meses_pagados": ya_pagadas,
                    "etiquetas": [self.etiquetas[0]],
                },
                f"MSI {descripcion}",
            )

    # ------------------------------------------------------------------- pagos

    def pagos_de_tarjeta(self) -> None:
        """Paga al corriente las dos primeras tarjetas; la tercera queda con vencidos."""
        for posicion, tarjeta in enumerate(self.tarjetas[:3]):
            if posicion == 2:
                pagar_hasta = 3  # solo los primeros cortes: el resto queda vencido
            else:
                pagar_hasta = len(self.meses) - 2  # deja al corriente los últimos
            dia_corte = _TARJETAS[posicion][1]
            for ordinal, (anio, mes) in enumerate(self.meses):
                if ordinal >= pagar_hasta:
                    break
                corte = _fecha(anio, mes, dia_corte)
                detalle = _exitosa(
                    self.cliente.get(f"/api/tarjetas/{tarjeta}/periodos/{corte.isoformat()}"),
                    "detalle de periodo",
                )
                cargado = detalle["total_cargado_centavos"]
                limite = date.fromisoformat(detalle["fecha_limite_pago"])
                if cargado <= 0 or not self._vigente(limite):
                    continue
                self._post(
                    f"/api/tarjetas/{tarjeta}/pagos",
                    {
                        "fecha": limite.isoformat(),
                        "monto_centavos": cargado,
                        "nota": f"Pago ficticio del corte {corte.isoformat()}",
                        "marcar_mensualidades_del_corte": True,
                        "fecha_corte": corte.isoformat(),
                    },
                    "pago de tarjeta",
                )

    def pagos_del_periodo_vigente(self) -> None:
        """Un pago parcial y otro que cubre las mensualidades MSI, ambos dentro del periodo en curso."""
        self._post(
            f"/api/tarjetas/{self.tarjetas[1]}/pagos",
            {"fecha": "2026-11-03", "monto_centavos": 100_000, "nota": "Abono parcial ficticio"},
            "pago parcial del periodo vigente",
        )
        cubierto = self._post(
            f"/api/tarjetas/{self.tarjetas[2]}/pagos",
            {
                "fecha": "2026-11-04",
                "monto_centavos": 133_333,
                "nota": "Pago ficticio de mensualidades",
                "marcar_mensualidades_del_corte": True,
                "fecha_corte": "2026-10-31",
            },
            "pago con mensualidades del periodo vigente",
        )
        assert cubierto["mensualidades_cubiertas"] > 0

    # ----------------------------------------------------------------- créditos

    def creditos(self) -> None:
        def transcurridos(primero: date, dias: int) -> int:
            """Pagos mensuales cuya fecha ya pasó, menos uno para dejar un vencido."""
            pagos = 0
            anio, mes = primero.year, primero.month
            while _fecha(anio, mes, dias) <= HOY_REFERENCIA:
                pagos += 1
                anio, mes = _desfase_de_meses(anio, mes, 1)
            return max(pagos - 1, 0)

        primero = self._no_antes(date(2026, 1, 15))
        simulacion = _exitosa(
            self.cliente.get(
                "/api/creditos/simular",
                params={
                    "monto_original_centavos": 18_000_000,
                    "num_pagos": 36,
                    "tasa_anual_bps": 1250,
                    "periodicidad": "mensual",
                },
            ),
            "simulación de crédito",
        )
        self._post(
            "/api/creditos",
            {
                "descripcion": "Crédito Automotriz Ficticio",
                "tipo": "automotriz",
                "institucion": "Banco Ficticio",
                "monto_original_centavos": 18_000_000,
                "num_pagos": 36,
                "pago_centavos": simulacion["pago_sugerido_centavos"],
                "tasa_anual_bps": 1250,
                "periodicidad": "mensual",
                "fecha_primer_pago": primero.isoformat(),
                "dia_pago_1": 15,
                "forma_pago": "debito",
                "pagos_realizados": transcurridos(primero, 15),
                "etiqueta_id": self.etiquetas[1],
            },
            "crédito con tasa",
        )
        primero = self._no_antes(date(2026, 5, 28))
        self._post(
            "/api/creditos",
            {
                "descripcion": "Préstamo Personal Ficticio",
                "tipo": "personal",
                "institucion": "Banco Ficticio",
                "monto_original_centavos": 1_800_000,
                "num_pagos": 12,
                "pago_centavos": 150_000,
                "periodicidad": "mensual",
                "fecha_primer_pago": primero.isoformat(),
                "dia_pago_1": 28,
                "forma_pago": "efectivo",
                "pagos_realizados": transcurridos(primero, 28),
            },
            "crédito sin tasa",
        )
        primero = self._no_antes(date(2026, 7, 1))
        self._post(
            "/api/creditos",
            {
                "descripcion": "Crédito de Nómina Ficticio",
                "tipo": "nomina",
                "institucion": "Empresa Ejemplo",
                "monto_original_centavos": 2_500_000,
                "num_pagos": 10,
                "pago_centavos": 250_000,
                "periodicidad": "mensual",
                "fecha_primer_pago": primero.isoformat(),
                "dia_pago_1": 1,
                "forma_pago": "descuento_nomina",
                "pagos_realizados": transcurridos(primero, 1),
            },
            "crédito por descuento de nómina",
        )

    # ------------------------------------------------------------------ ingresos

    def ingresos(self) -> None:
        for posicion, (anio, mes) in enumerate(self.meses):
            for quincena, dia in enumerate((1, 15), start=1):
                fecha = _fecha(anio, mes, dia)
                if self._vigente(fecha):
                    self._post(
                        "/api/ingresos",
                        {
                            "fecha": fecha.isoformat(),
                            "tipo": "nomina",
                            "monto_centavos": 1_800_000 + posicion * 1_000 + quincena,
                            "descripcion": f"Nómina Ficticia {anio}-{mes:02d} q{quincena}",
                        },
                        "ingreso de nómina",
                    )
            if mes in (6, 12) and self._vigente(_fecha(anio, mes, 20)):
                self._post(
                    "/api/ingresos",
                    {
                        "fecha": _fecha(anio, mes, 20).isoformat(),
                        "tipo": "bono",
                        "monto_centavos": 900_000,
                        "descripcion": f"Bono Ficticio {anio}-{mes:02d}",
                    },
                    "ingreso de bono",
                )

    def recurrentes(self) -> None:
        self._post(
            "/api/ingresos-recurrentes",
            {
                "descripcion": "Nómina Recurrente Ficticia",
                "tipo": "nomina",
                "monto_centavos": 1_500_000,
                "monto_centavos_2": 1_450_000,
                "periodicidad": "quincenal",
                "dia_pago_1": 15,
                "dia_pago_2": 31,
                "fecha_inicio": self._no_antes(date(2026, 10, 15)).isoformat(),
            },
            "ingreso recurrente",
        )
        self._post(
            "/api/gastos-recurrentes",
            {
                "descripcion": "Suscripción Ejemplo",
                "monto_centavos": 19_900,
                "periodicidad": "mensual",
                "dia_cobro": 10,
                "metodo_pago": "debito",
                "etiqueta_id": self.etiquetas[2],
                "fecha_inicio": self._no_antes(date(2026, 9, 10)).isoformat(),
            },
            "gasto recurrente",
        )

    # --------------------------------------------------------- presupuestos y ahorro

    def presupuestos(self) -> None:
        for posicion, (anio, mes) in enumerate(self.meses[-12:]):
            _exitosa(
                self.cliente.put(
                    "/api/presupuestos",
                    json={
                        "anio": anio,
                        "mes": mes,
                        "presupuestos": [
                            {
                                "etiqueta_id": etiqueta,
                                "monto_centavos": 400_000 + 150_000 * orden + posicion * 5_000,
                            }
                            for orden, etiqueta in enumerate(self.etiquetas[:3])
                        ],
                    },
                ),
                f"presupuestos {anio}-{mes:02d}",
            )

    def presupuesto_en_alerta(self) -> None:
        """Deja un presupuesto de noviembre a medio camino entre la alerta y el exceso."""
        umbrales = _exitosa(self.cliente.get("/api/configuracion"), "configuración")
        porcentaje = (
            umbrales["umbral_presupuesto_alerta"] + umbrales["umbral_presupuesto_excedido"]
        ) // 2
        mes = _exitosa(self.cliente.get("/api/presupuestos?anio=2026&mes=11"), "presupuestos")
        montos = {p["etiqueta_id"]: p["monto_centavos"] for p in mes["presupuestos"]}
        gastada = next(p for p in mes["presupuestos"] if p["gastado_centavos"] > 0)
        montos[gastada["etiqueta_id"]] = gastada["gastado_centavos"] * 100 // porcentaje
        resultado = _exitosa(
            self.cliente.put(
                "/api/presupuestos",
                json={
                    "anio": 2026,
                    "mes": 11,
                    "presupuestos": [
                        {"etiqueta_id": e, "monto_centavos": m} for e, m in montos.items()
                    ],
                },
            ),
            "presupuesto en alerta",
        )
        assert any(p["nivel_alerta"] == "alerta" for p in resultado["presupuestos"])

    def ahorro(self) -> None:
        caja = self._post(
            "/api/ahorro",
            {
                "nombre": "Caja Ficticia",
                "banco": "Banco Ficticio",
                "tasa_anual_bps": 450,
                "periodicidad_abono": "mensual",
                "dia_rendimiento": 1,
            },
            "caja de ahorro",
        )
        for posicion, (anio, mes) in enumerate(self.meses):
            fecha = _fecha(anio, mes, 3)
            if self._vigente(fecha):
                self._post(
                    "/api/cuentas/transferencias",
                    {
                        "origen_id": None,
                        "destino_id": caja["id"],
                        "fecha": fecha.isoformat(),
                        "monto_centavos": 200_000 + posicion * 100,
                        "nota": f"Aportación ficticia {anio}-{mes:02d}",
                    },
                    "aportación de ahorro",
                )


def sembrar(cliente: TestClient, meses: int, ids_fijos: bool = True) -> dict[str, int]:
    """Crea el escenario con los últimos ``meses`` meses y devuelve los ids útiles.

    Con ``ids_fijos=False`` no exige que las tarjetas sean la 1 a la 4: sirve para
    sembrar en una base que no se reinició, como hace ``scripts/medir_consultas.py``.
    """
    siembra = _Siembra(cliente, meses)
    siembra.crear_tarjetas(ids_fijos)
    siembra.gastos()
    siembra.msi()
    siembra.pagos_de_tarjeta()
    siembra.pagos_del_periodo_vigente()
    siembra.creditos()
    siembra.ingresos()
    siembra.recurrentes()
    siembra.presupuestos()
    siembra.presupuesto_en_alerta()
    siembra.ahorro()
    siembra.desactivar_tarjeta()
    return {f"tarjeta_{n}_id": tarjeta for n, tarjeta in enumerate(siembra.tarjetas, start=1)}
