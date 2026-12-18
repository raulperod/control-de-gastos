"""Orden y salvaguardas de la publicación por entorno. Nunca publica: usa un ``correr`` falso."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

RAIZ = Path(__file__).resolve().parents[2]
_especificacion = importlib.util.spec_from_file_location(
    "desplegar", RAIZ / "scripts" / "desplegar.py"
)
desplegar = importlib.util.module_from_spec(_especificacion)
sys.modules["desplegar"] = desplegar
_especificacion.loader.exec_module(desplegar)

CONTRASENA = "clave-ficticia-9876"
URL_ENSAYO = f"postgresql://postgres:{CONTRASENA}@db.ejemplo-ficticio.supabase.co:5432/postgres"
URL_SUPABASE = "https://ejemplo-ficticio.supabase.co"
DOMINIO_APP = "gastos.ejemplo-ficticio.com"
DOMINIO_MCP = "mcp-gastos.ejemplo-ficticio.com"
LINEAS_DE_DOMINIO = f"FINANZAS_DOMINIO_APP={DOMINIO_APP}\nFINANZAS_DOMINIO_MCP={DOMINIO_MCP}\n"
NOMBRES = [
    "Pruebas del backend",
    "Pruebas del frontend",
    "Pruebas de nube",
    "Pruebas de nube-mcp",
    "Compilación del frontend",
    "Encabezados de seguridad",
    "Migraciones de la base",
    "Despliegue del Worker",
    "Despliegue de gastos-mcp",
]


def _nombres_esperados(entorno):
    return NOMBRES if entorno == "produccion" else NOMBRES[:-1]


def _indice(nombre: str) -> int:
    """Posición del paso en la lista, desde su nombre y no desde un número fijo."""
    return NOMBRES.index(nombre)


LLAVE_PUBLICA_FICTICIA = '{\\"kty\\":\\"OKP\\",\\"crv\\":\\"Ed25519\\",\\"x\\":\\"ficticia\\"}'


def _escribir_wrangler(raiz: Path, *, id_kv: str = "0123456789abcdef0123456789abcdef", llave: str | None = None):
    """Los dos archivos de Wrangler de producción que revisa la guarda, en forma JSONC."""
    llave = LLAVE_PUBLICA_FICTICIA if llave is None else llave
    (raiz / "nube-mcp").mkdir(exist_ok=True)
    (raiz / "nube").mkdir(exist_ok=True)
    (raiz / "nube-mcp" / "wrangler.produccion.jsonc").write_text(
        '{\n  // Antes del primer despliegue el dueño pega aquí su id.\n'
        f'  "kv_namespaces": [{{ "binding": "OAUTH_KV", "id": "{id_kv}" }}],\n'
        '  "vars": { "URL_APP": "", "URL_MCP": "" }\n}\n',
        encoding="utf-8",
    )
    (raiz / "nube" / "wrangler.produccion.jsonc").write_text(
        '{\n  "name": "control-gastos",\n  "vars": {\n    "FINANZAS_SUPABASE_URL": "",\n'
        '    // JWK pública Ed25519 del servidor MCP.\n'
        f'    "FINANZAS_LLAVE_PUBLICA_MCP": "{llave}"\n  }}\n}}\n',
        encoding="utf-8",
    )


@pytest.fixture(params=["ensayo", "produccion"])
def entorno(request):
    return request.param


@pytest.fixture
def variable(entorno):
    return desplegar.ENTORNOS[entorno].variable_migraciones


def _preparar(tmp_path, monkeypatch, nombre):
    (tmp_path / "frontend").mkdir()
    (tmp_path / "frontend" / f".env.{nombre}.local").write_text(
        f"# comentario\n\nVITE_SUPABASE_URL={URL_SUPABASE}\nVITE_SUPABASE_PUBLISHABLE_KEY=llave\n"
        + LINEAS_DE_DOMINIO,
        encoding="utf-8",
    )
    monkeypatch.setenv(desplegar.ENTORNOS[nombre].variable_migraciones, URL_ENSAYO)
    _escribir_wrangler(tmp_path)
    return tmp_path


@pytest.fixture
def raiz(tmp_path, monkeypatch, entorno):
    return _preparar(tmp_path, monkeypatch, entorno)


def _correr_que_falla_en(indice: int, llamados: list):
    def correr(comando, **_):
        llamados.append(comando)
        return SimpleNamespace(returncode=1 if len(llamados) == indice else 0)

    return correr


def test_el_orden_de_los_pasos_es_fijo(raiz, entorno):
    assert [p.nombre for p in desplegar.pasos(raiz, entorno)] == _nombres_esperados(entorno)


def test_npm_y_npx_se_invocan_con_el_nombre_de_windows(raiz, entorno):
    lista = desplegar.pasos(raiz, entorno)
    assert lista[_indice("Pruebas del frontend")].comando[0] in ("npm", "npm.cmd")
    assert lista[_indice("Despliegue del Worker")].comando[0] in ("npx", "npx.cmd")
    if entorno == "produccion":
        assert lista[_indice("Despliegue de gastos-mcp")].comando[0] in ("npx", "npx.cmd")
    assert lista[_indice("Compilación del frontend")].comando[-2:] == ["--mode", entorno]


def test_encabezados_reciben_la_url_del_archivo(raiz, entorno):
    paso = desplegar.pasos(raiz, entorno)[_indice("Encabezados de seguridad")]
    assert paso.entorno_extra == {"VITE_SUPABASE_URL": URL_SUPABASE}


def test_un_fallo_detiene_los_pasos_siguientes(raiz, entorno, capsys):
    llamados: list = []
    numero = _indice("Pruebas de nube") + 1
    codigo = desplegar.ejecutar(desplegar.pasos(raiz, entorno), correr=_correr_que_falla_en(numero, llamados))
    assert codigo != 0
    assert len(llamados) == numero
    assert "Pruebas de nube" in capsys.readouterr().out


def test_todo_en_verde_devuelve_cero(raiz, entorno):
    llamados: list = []
    assert desplegar.ejecutar(desplegar.pasos(raiz, entorno), correr=_correr_que_falla_en(0, llamados)) == 0
    assert len(llamados) == len(_nombres_esperados(entorno))


def test_sin_la_variable_de_migraciones_se_niega(raiz, entorno, variable, monkeypatch):
    monkeypatch.delenv(variable)
    with pytest.raises(desplegar.ErrorDelScript):
        desplegar.pasos(raiz, entorno)


@pytest.mark.parametrize("anfitrion", ["127.0.0.1", "localhost", "host.docker.internal"])
def test_una_base_local_se_rechaza(raiz, entorno, variable, monkeypatch, anfitrion):
    monkeypatch.setenv(
        variable, f"postgresql://postgres:x@{anfitrion}:55322/postgres"
    )
    with pytest.raises(desplegar.ErrorDelScript):
        desplegar.pasos(raiz, entorno)


def test_sin_archivo_de_ensayo_se_niega(raiz, entorno):
    (raiz / "frontend" / f".env.{entorno}.local").unlink()
    with pytest.raises(desplegar.ErrorDelScript):
        desplegar.pasos(raiz, entorno)


def test_archivo_sin_la_url_se_niega(raiz, entorno):
    (raiz / "frontend" / f".env.{entorno}.local").write_text("OTRA=1\n", encoding="utf-8")
    with pytest.raises(desplegar.ErrorDelScript):
        desplegar.pasos(raiz, entorno)


def test_main_no_corre_nada_si_se_niega(entorno, variable, monkeypatch, capsys):
    monkeypatch.delenv(variable, raising=False)
    monkeypatch.setattr(desplegar.subprocess, "run", lambda *a, **k: pytest.fail("corrió algo"))
    monkeypatch.setattr(desplegar, "salida_de_git", lambda *a: "" if a[1] == "status" else "nube")
    # Esta prueba mira la variable de migraciones; la guarda de gastos-mcp tiene las suyas.
    monkeypatch.setattr(desplegar, "comprobar_configuracion_mcp", lambda *a: None)
    assert desplegar.main(["--entorno", entorno]) == 1
    assert variable in capsys.readouterr().err


def test_sin_entorno_es_error(monkeypatch):
    monkeypatch.setattr(desplegar.subprocess, "run", lambda *a, **k: pytest.fail("corrió algo"))
    with pytest.raises(SystemExit) as salida:
        desplegar.main([])
    assert salida.value.code != 0


def test_un_entorno_desconocido_es_error():
    with pytest.raises(SystemExit) as salida:
        desplegar.main(["--entorno", "pruebas"])
    assert salida.value.code != 0


def _git_falso(estado: str, rama: str):
    return lambda *argumentos: estado if argumentos[1] == "status" else rama


def _main_sin_correr(monkeypatch, entorno, estado, rama):
    monkeypatch.setattr(desplegar, "salida_de_git", _git_falso(estado, rama))
    monkeypatch.setattr(desplegar.subprocess, "run", lambda *a, **k: pytest.fail("corrió algo"))
    return desplegar.main(["--entorno", entorno])


def test_produccion_se_niega_con_cambios_sin_commit(monkeypatch, capsys):
    assert _main_sin_correr(monkeypatch, "produccion", " M backend/app/x.py", "nube") == 1
    assert "sin commit" in capsys.readouterr().err


@pytest.mark.parametrize("rama", ["otra-rama", "", "HEAD"])
def test_produccion_se_niega_fuera_de_nube_o_master(monkeypatch, capsys, rama):
    assert _main_sin_correr(monkeypatch, "produccion", "", rama) == 1
    assert "rama" in capsys.readouterr().err


@pytest.mark.parametrize("rama", ["nube", "master"])
def test_produccion_con_arbol_limpio_y_rama_valida_corre(tmp_path, monkeypatch, rama):
    llamados: list = []
    monkeypatch.setattr(desplegar, "RAIZ", _preparar(tmp_path, monkeypatch, "produccion"))
    monkeypatch.setattr(desplegar, "salida_de_git", _git_falso("", rama))
    monkeypatch.setattr(desplegar.subprocess, "run", _correr_que_falla_en(0, llamados))
    assert desplegar.main(["--entorno", "produccion"]) == 0
    assert len(llamados) == len(NOMBRES)


def test_ensayo_no_pide_candados_de_git(tmp_path, monkeypatch):
    monkeypatch.setattr(desplegar, "RAIZ", _preparar(tmp_path, monkeypatch, "ensayo"))
    monkeypatch.setattr(desplegar, "salida_de_git", lambda *a: pytest.fail("consultó git"))
    monkeypatch.setattr(desplegar.subprocess, "run", _correr_que_falla_en(0, []))
    assert desplegar.main(["--entorno", "ensayo"]) == 0


def test_ensayo_no_publica_gastos_mcp_y_lo_dice(tmp_path, monkeypatch, capsys):
    llamados: list = []
    monkeypatch.setattr(desplegar, "RAIZ", _preparar(tmp_path, monkeypatch, "ensayo"))
    monkeypatch.setattr(desplegar.subprocess, "run", _correr_que_falla_en(0, llamados))
    assert desplegar.main(["--entorno", "ensayo"]) == 0
    assert len(llamados) == len(_nombres_esperados("ensayo"))
    assert all("wrangler.produccion.jsonc" not in " ".join(c) for c in llamados)
    assert "gastos-mcp solo se publica en producción" in capsys.readouterr().out


def test_produccion_usa_su_archivo_de_wrangler_y_su_env():
    produccion = desplegar.ENTORNOS["produccion"]
    assert produccion.wrangler == "wrangler.produccion.jsonc"
    assert produccion.variable_migraciones == "FINANZAS_URL_MIGRACIONES_PRODUCCION"
    assert produccion.modo == "produccion"
    assert produccion.archivo_env == ".env.produccion.local"
    ensayo = desplegar.ENTORNOS["ensayo"]
    assert (ensayo.wrangler, ensayo.variable_migraciones) == ("wrangler.jsonc", "FINANZAS_URL_MIGRACIONES_ENSAYO")


def test_gastos_mcp_se_prueba_despues_de_nube_y_se_despliega_despues_de_la_app(raiz, entorno):
    nombres = [p.nombre for p in desplegar.pasos(raiz, entorno)]
    assert nombres.index("Pruebas de nube-mcp") == nombres.index("Pruebas de nube") + 1
    if entorno == "produccion":
        assert nombres.index("Despliegue de gastos-mcp") == nombres.index("Despliegue del Worker") + 1


@pytest.mark.parametrize("entorno", ["produccion"])
def test_gastos_mcp_se_despliega_con_su_wrangler_de_produccion(raiz, entorno):
    lista = {p.nombre: p for p in desplegar.pasos(raiz, entorno)}
    paso = lista["Despliegue de gastos-mcp"]
    assert paso.cwd == raiz / "nube-mcp"
    assert paso.comando[1:] == ["wrangler", "deploy", "-c", desplegar.WRANGLER_GENERADO]
    assert lista["Pruebas de nube-mcp"].cwd == raiz / "nube-mcp"
    assert lista["Pruebas de nube-mcp"].comando[1:] == ["run", "pruebas"]


def test_el_despliegue_usa_el_wrangler_del_entorno(raiz, entorno):
    comando = {p.nombre: p for p in desplegar.pasos(raiz, entorno)}["Despliegue del Worker"].comando
    esperado = desplegar.WRANGLER_GENERADO if entorno == "produccion" else desplegar.ENTORNOS[entorno].wrangler
    assert comando[comando.index("-c") + 1] == esperado


def test_una_variable_de_migraciones_ajena_no_sirve(raiz, entorno, monkeypatch):
    ajena = "FINANZAS_URL_MIGRACIONES_ENSAYO" if entorno == "produccion" else "FINANZAS_URL_MIGRACIONES_PRODUCCION"
    monkeypatch.delenv(desplegar.ENTORNOS[entorno].variable_migraciones)
    monkeypatch.setenv(ajena, URL_ENSAYO)
    with pytest.raises(desplegar.ErrorDelScript):
        desplegar.pasos(raiz, entorno)


def test_la_salida_nunca_contiene_la_contrasena(raiz, entorno, capsys):
    numero = _indice("Migraciones de la base") + 1
    desplegar.ejecutar(desplegar.pasos(raiz, entorno), correr=_correr_que_falla_en(numero, []))
    salida = capsys.readouterr()
    assert CONTRASENA not in salida.out + salida.err


def test_solo_alembic_recibe_la_url_de_ensayo(raiz, entorno):
    lista = {p.nombre: p for p in desplegar.pasos(raiz, entorno)}
    assert URL_ENSAYO not in lista["Pruebas del backend"].entorno_extra.values()
    assert lista["Migraciones de la base"].entorno_extra["FINANZAS_URL_MIGRACIONES"] == URL_ENSAYO
    otros = [p for n, p in lista.items() if n != "Migraciones de la base"]
    assert all(URL_ENSAYO not in p.entorno_extra.values() for p in otros)
    local = lista["Pruebas del backend"].entorno_extra
    assert all("127.0.0.1" in valor for valor in local.values())


def _entornos_por_paso(raiz, entorno) -> dict[str, dict[str, str]]:
    capturados: dict[str, dict[str, str]] = {}
    lista = desplegar.pasos(raiz, entorno)
    nombres = iter(p.nombre for p in lista)

    def correr(comando, *, env, **_):
        capturados[next(nombres)] = env
        return SimpleNamespace(returncode=0)

    desplegar.ejecutar(lista, correr=correr)
    return capturados


def test_la_url_de_ensayo_solo_llega_al_entorno_de_alembic(raiz, entorno, variable):
    entornos = _entornos_por_paso(raiz, entorno)
    assert entornos["Migraciones de la base"]["FINANZAS_URL_MIGRACIONES"] == URL_ENSAYO
    for nombre, entorno in entornos.items():
        assert variable not in entorno, nombre
        if nombre != "Migraciones de la base":
            assert URL_ENSAYO not in entorno.values(), nombre


def test_las_variables_vite_del_shell_no_llegan_a_los_pasos(raiz, entorno, monkeypatch):
    monkeypatch.setenv("VITE_SUPABASE_URL", "https://otro-proyecto.ejemplo")
    monkeypatch.setenv("VITE_SUPABASE_PUBLISHABLE_KEY", "llave-del-shell")
    entornos = _entornos_por_paso(raiz, entorno)
    assert "VITE_SUPABASE_URL" not in entornos["Compilación del frontend"]
    assert "VITE_SUPABASE_PUBLISHABLE_KEY" not in entornos["Compilación del frontend"]
    assert entornos["Encabezados de seguridad"]["VITE_SUPABASE_URL"] == URL_SUPABASE


def test_el_despliegue_pasa_la_url_de_supabase_del_archivo(raiz, entorno):
    comando = {p.nombre: p for p in desplegar.pasos(raiz, entorno)}["Despliegue del Worker"].comando
    assert "--var" in comando
    assert comando[comando.index("--var") + 1] == f"FINANZAS_SUPABASE_URL:{URL_SUPABASE}"


def test_la_url_de_supabase_se_normaliza_sin_diagonal_final(raiz, entorno):
    (raiz / "frontend" / f".env.{entorno}.local").write_text(
        f"VITE_SUPABASE_URL={URL_SUPABASE}//\nVITE_SUPABASE_PUBLISHABLE_KEY=llave\n" + LINEAS_DE_DOMINIO,
        encoding="utf-8",
    )
    comando = {p.nombre: p for p in desplegar.pasos(raiz, entorno)}["Despliegue del Worker"].comando
    assert comando[comando.index("--var") + 1] == f"FINANZAS_SUPABASE_URL:{URL_SUPABASE}"


def test_las_conexiones_del_shell_no_llegan_a_pasos_que_no_las_piden(raiz, entorno, monkeypatch):
    monkeypatch.setenv("FINANZAS_URL_MIGRACIONES", "postgresql://shell:x@db.otro.ejemplo/postgres")
    monkeypatch.setenv("FINANZAS_URL_BASE_DATOS", "postgresql://shell:y@db.otro.ejemplo/postgres")
    entornos = _entornos_por_paso(raiz, entorno)
    for nombre in ("Pruebas del frontend", "Pruebas de nube", "Pruebas de nube-mcp", "Compilación del frontend",
                   "Encabezados de seguridad", "Despliegue del Worker", "Despliegue de gastos-mcp"):
        if nombre not in entornos:
            continue
        assert "FINANZAS_URL_MIGRACIONES" not in entornos[nombre], nombre
        assert "FINANZAS_URL_BASE_DATOS" not in entornos[nombre], nombre
    local = desplegar.ENTORNO_PRUEBAS_LOCAL
    assert entornos["Pruebas del backend"]["FINANZAS_URL_BASE_DATOS"] == local["FINANZAS_URL_BASE_DATOS"]
    assert entornos["Pruebas del backend"]["FINANZAS_URL_MIGRACIONES"] == local["FINANZAS_URL_MIGRACIONES"]
    assert entornos["Migraciones de la base"]["FINANZAS_URL_MIGRACIONES"] == URL_ENSAYO
    assert "FINANZAS_URL_BASE_DATOS" not in entornos["Migraciones de la base"]


@pytest.mark.parametrize("faltante", ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"])
@pytest.mark.parametrize("forma", ["ausente", "vacia"])
def test_el_archivo_debe_traer_las_dos_llaves_de_vite(raiz, entorno, faltante, forma):
    otra = {"VITE_SUPABASE_URL": URL_SUPABASE, "VITE_SUPABASE_PUBLISHABLE_KEY": "llave-ficticia"}
    del otra[faltante]
    lineas = [f"{clave}={valor}" for clave, valor in otra.items()]
    if forma == "vacia":
        lineas.append(f"{faltante}=")
    (raiz / "frontend" / f".env.{entorno}.local").write_text("\n".join(lineas) + "\n", encoding="utf-8")
    with pytest.raises(desplegar.ErrorDelScript) as error:
        desplegar.pasos(raiz, entorno)
    assert faltante in str(error.value)
    assert "llave-ficticia" not in str(error.value)
    assert URL_SUPABASE not in str(error.value)


def _main_de_produccion(tmp_path, monkeypatch):
    llamados: list = []
    monkeypatch.setattr(desplegar, "RAIZ", _preparar(tmp_path, monkeypatch, "produccion"))
    monkeypatch.setattr(desplegar, "salida_de_git", _git_falso("", "master"))
    monkeypatch.setattr(desplegar.subprocess, "run", _correr_que_falla_en(0, llamados))
    return llamados


def test_produccion_se_niega_si_el_kv_de_gastos_mcp_sigue_pendiente(tmp_path, monkeypatch, capsys):
    llamados = _main_de_produccion(tmp_path, monkeypatch)
    _escribir_wrangler(tmp_path, id_kv="PENDIENTE-id-del-KV-OAUTH_KV")
    assert desplegar.main(["--entorno", "produccion"]) == 1
    assert llamados == []
    assert "PENDIENTE" in capsys.readouterr().err


@pytest.mark.parametrize("llave", ["", "   "])
def test_produccion_se_niega_sin_la_llave_publica_del_mcp(tmp_path, monkeypatch, capsys, llave):
    llamados = _main_de_produccion(tmp_path, monkeypatch)
    _escribir_wrangler(tmp_path, llave=llave)
    assert desplegar.main(["--entorno", "produccion"]) == 1
    assert llamados == []
    assert "FINANZAS_LLAVE_PUBLICA_MCP" in capsys.readouterr().err


def test_produccion_se_niega_si_falta_la_llave_publica_en_el_archivo(tmp_path, monkeypatch, capsys):
    llamados = _main_de_produccion(tmp_path, monkeypatch)
    (tmp_path / "nube" / "wrangler.produccion.jsonc").write_text('{ "vars": {} }\n', encoding="utf-8")
    assert desplegar.main(["--entorno", "produccion"]) == 1
    assert llamados == []
    assert "FINANZAS_LLAVE_PUBLICA_MCP" in capsys.readouterr().err


@pytest.mark.parametrize(
    "comentario",
    [
        f'    // "FINANZAS_LLAVE_PUBLICA_MCP": "{LLAVE_PUBLICA_FICTICIA}",\n',
        f'    /* "FINANZAS_LLAVE_PUBLICA_MCP": "{LLAVE_PUBLICA_FICTICIA}", */\n',
        f'    /*\n    "FINANZAS_LLAVE_PUBLICA_MCP": "{LLAVE_PUBLICA_FICTICIA}",\n    */\n',
    ],
)
def test_una_llave_comentada_antes_de_la_real_vacia_no_cuenta(tmp_path, monkeypatch, capsys, comentario):
    llamados = _main_de_produccion(tmp_path, monkeypatch)
    (tmp_path / "nube" / "wrangler.produccion.jsonc").write_text(
        '{\n  "vars": {\n    "FINANZAS_SUPABASE_URL": "https://ejemplo-ficticio.supabase.co",\n'
        + comentario
        + '    "FINANZAS_LLAVE_PUBLICA_MCP": ""\n  }\n}\n',
        encoding="utf-8",
    )
    assert desplegar.main(["--entorno", "produccion"]) == 1
    assert llamados == []
    assert "FINANZAS_LLAVE_PUBLICA_MCP" in capsys.readouterr().err


def test_las_barras_dentro_de_una_cadena_no_son_comentario(tmp_path, monkeypatch):
    llamados = _main_de_produccion(tmp_path, monkeypatch)
    (tmp_path / "nube" / "wrangler.produccion.jsonc").write_text(
        '{ "vars": { "FINANZAS_SUPABASE_URL": "https://ejemplo-ficticio.supabase.co/*x", '
        f'"FINANZAS_LLAVE_PUBLICA_MCP": "{LLAVE_PUBLICA_FICTICIA}" }} }}\n',
        encoding="utf-8",
    )
    assert desplegar.main(["--entorno", "produccion"]) == 0
    assert len(llamados) == len(NOMBRES)


def test_un_pendiente_en_un_comentario_no_frena_la_publicacion(tmp_path, monkeypatch):
    llamados = _main_de_produccion(tmp_path, monkeypatch)
    (tmp_path / "nube-mcp" / "wrangler.produccion.jsonc").write_text(
        '{\n  // Antes decía PENDIENTE; ya se pegó el id.\n'
        '  "kv_namespaces": [{ "binding": "OAUTH_KV", "id": "0123456789abcdef0123456789abcdef" }]\n}\n',
        encoding="utf-8",
    )
    assert desplegar.main(["--entorno", "produccion"]) == 0
    assert len(llamados) == len(NOMBRES)


def test_produccion_con_kv_y_llave_publica_corre(tmp_path, monkeypatch):
    llamados = _main_de_produccion(tmp_path, monkeypatch)
    assert desplegar.main(["--entorno", "produccion"]) == 0
    assert len(llamados) == len(NOMBRES)


def test_ensayo_no_revisa_la_configuracion_de_produccion(tmp_path, monkeypatch):
    monkeypatch.setattr(desplegar, "RAIZ", _preparar(tmp_path, monkeypatch, "ensayo"))
    _escribir_wrangler(tmp_path, id_kv="PENDIENTE", llave="")
    monkeypatch.setattr(desplegar.subprocess, "run", _correr_que_falla_en(0, []))
    assert desplegar.main(["--entorno", "ensayo"]) == 0


# --- El dominio propio vive en frontend/.env.produccion.local, no en el repositorio ---


def _escribir_env(raiz: Path, nombre: str, extra: str) -> None:
    (raiz / "frontend" / f".env.{nombre}.local").write_text(
        f"VITE_SUPABASE_URL={URL_SUPABASE}\nVITE_SUPABASE_PUBLISHABLE_KEY=llave\n{extra}", encoding="utf-8"
    )


def _por_nombre(raiz, entorno) -> dict:
    return {p.nombre: p for p in desplegar.pasos(raiz, entorno)}


@pytest.mark.parametrize("faltante", ["FINANZAS_DOMINIO_APP", "FINANZAS_DOMINIO_MCP"])
@pytest.mark.parametrize("forma", ["ausente", "vacia"])
def test_produccion_exige_los_dos_dominios(tmp_path, monkeypatch, faltante, forma):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    otra = {"FINANZAS_DOMINIO_APP": DOMINIO_APP, "FINANZAS_DOMINIO_MCP": DOMINIO_MCP}
    del otra[faltante]
    extra = "".join(f"{c}={v}\n" for c, v in otra.items()) + (f"{faltante}=\n" if forma == "vacia" else "")
    _escribir_env(raiz, "produccion", extra)
    with pytest.raises(desplegar.ErrorDelScript) as error:
        desplegar.pasos(raiz, "produccion")
    assert faltante in str(error.value)


@pytest.mark.parametrize(
    "dominio",
    [
        "https://gastos.ejemplo-ficticio.com",
        "gastos.ejemplo-ficticio.com/",
        "gastos.ejemplo-ficticio.com:443",
        "Gastos.Ejemplo-Ficticio.com",
        "gastos",
        "gastos..ejemplo.com",
        "-gastos.ejemplo.com",
        "gastos ejemplo.com",
    ],
)
def test_un_dominio_que_no_es_nombre_de_host_se_rechaza(tmp_path, monkeypatch, dominio):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    _escribir_env(raiz, "produccion", f"FINANZAS_DOMINIO_APP={dominio}\nFINANZAS_DOMINIO_MCP={DOMINIO_MCP}\n")
    with pytest.raises(desplegar.ErrorDelScript) as error:
        desplegar.pasos(raiz, "produccion")
    assert "FINANZAS_DOMINIO_APP" in str(error.value)


def test_los_dos_dominios_deben_ser_distintos(tmp_path, monkeypatch):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    _escribir_env(raiz, "produccion", f"FINANZAS_DOMINIO_APP={DOMINIO_APP}\nFINANZAS_DOMINIO_MCP={DOMINIO_APP}\n")
    with pytest.raises(desplegar.ErrorDelScript):
        desplegar.pasos(raiz, "produccion")


def test_ensayo_no_pide_dominios_ni_genera_archivos(tmp_path, monkeypatch):
    raiz = _preparar(tmp_path, monkeypatch, "ensayo")
    _escribir_env(raiz, "ensayo", "")
    lista = desplegar.pasos(raiz, "ensayo")
    assert all(not p.archivos_temporales for p in lista)
    assert "VITE_URL_MCP" not in {p.nombre: p for p in lista}["Compilación del frontend"].entorno_extra


def _generado(paso) -> tuple[Path, dict]:
    [(ruta, texto)] = paso.archivos_temporales.items()
    return ruta, json.loads(texto)


def test_el_worker_de_produccion_se_publica_con_las_rutas_de_su_dominio(tmp_path, monkeypatch):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    paso = _por_nombre(raiz, "produccion")["Despliegue del Worker"]
    ruta, configuracion = _generado(paso)
    # Junto al versionado: `main`, `assets` e `image` son relativos a la carpeta del archivo.
    assert ruta == raiz / "nube" / desplegar.WRANGLER_GENERADO
    assert paso.cwd == raiz / "nube"
    assert paso.comando[paso.comando.index("-c") + 1] == desplegar.WRANGLER_GENERADO
    assert configuracion["routes"] == [{"pattern": DOMINIO_APP, "custom_domain": True}]
    assert configuracion["name"] == "control-gastos"
    assert configuracion["vars"]["FINANZAS_LLAVE_PUBLICA_MCP"] == json.loads(f'"{LLAVE_PUBLICA_FICTICIA}"')


def test_gastos_mcp_se_publica_con_su_dominio_y_las_urls(tmp_path, monkeypatch):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    paso = _por_nombre(raiz, "produccion")["Despliegue de gastos-mcp"]
    ruta, configuracion = _generado(paso)
    assert ruta == raiz / "nube-mcp" / desplegar.WRANGLER_GENERADO
    assert configuracion["routes"] == [{"pattern": DOMINIO_MCP, "custom_domain": True}]
    assert configuracion["vars"] == {"URL_APP": f"https://{DOMINIO_APP}", "URL_MCP": f"https://{DOMINIO_MCP}"}
    assert configuracion["kv_namespaces"][0]["binding"] == "OAUTH_KV"


def test_la_compilacion_de_produccion_recibe_la_direccion_del_mcp(tmp_path, monkeypatch):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    paso = _por_nombre(raiz, "produccion")["Compilación del frontend"]
    assert paso.entorno_extra == {"VITE_URL_MCP": f"https://{DOMINIO_MCP}/mcp"}
    entornos = _entornos_por_paso(raiz, "produccion")
    assert entornos["Compilación del frontend"]["VITE_URL_MCP"] == f"https://{DOMINIO_MCP}/mcp"


def _correr_que_mira(raiz, vistos: list, codigo: int = 0, excepcion: Exception | None = None):
    def correr(comando, *, cwd, **_):
        if "-c" in comando:
            archivo = Path(cwd) / comando[comando.index("-c") + 1]
            vistos.append((archivo, archivo.is_file() and json.loads(archivo.read_text(encoding="utf-8"))))
            if excepcion is not None:
                raise excepcion
            return SimpleNamespace(returncode=codigo)
        return SimpleNamespace(returncode=0)

    return correr


def test_el_archivo_generado_existe_durante_el_despliegue_y_se_borra_al_terminar(tmp_path, monkeypatch):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    vistos: list = []
    assert desplegar.ejecutar(desplegar.pasos(raiz, "produccion"), correr=_correr_que_mira(raiz, vistos)) == 0
    assert [archivo for archivo, _ in vistos] == [
        raiz / "nube" / desplegar.WRANGLER_GENERADO,
        raiz / "nube-mcp" / desplegar.WRANGLER_GENERADO,
    ]
    assert all(configuracion and "routes" in configuracion for _, configuracion in vistos)
    assert not (raiz / "nube" / desplegar.WRANGLER_GENERADO).exists()
    assert not (raiz / "nube-mcp" / desplegar.WRANGLER_GENERADO).exists()


def test_el_archivo_generado_se_borra_aunque_falle_el_despliegue(tmp_path, monkeypatch):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    vistos: list = []
    assert desplegar.ejecutar(desplegar.pasos(raiz, "produccion"), correr=_correr_que_mira(raiz, vistos, 1)) != 0
    assert len(vistos) == 1 and vistos[0][1]
    assert not (raiz / "nube" / desplegar.WRANGLER_GENERADO).exists()


def test_el_archivo_generado_se_borra_si_wrangler_no_arranca(tmp_path, monkeypatch):
    raiz = _preparar(tmp_path, monkeypatch, "produccion")
    vistos: list = []
    correr = _correr_que_mira(raiz, vistos, excepcion=OSError("sin npx"))
    assert desplegar.ejecutar(desplegar.pasos(raiz, "produccion"), correr=correr) != 0
    assert not (raiz / "nube" / desplegar.WRANGLER_GENERADO).exists()


def test_el_archivo_generado_lo_ignora_git():
    for carpeta in ("nube", "nube-mcp"):
        lineas = (RAIZ / carpeta / ".gitignore").read_text(encoding="utf-8").splitlines()
        assert desplegar.WRANGLER_GENERADO in lineas, carpeta


@pytest.mark.parametrize("carpeta", ["nube", "nube-mcp"])
def test_el_wrangler_versionado_no_trae_dominio(carpeta):
    texto = desplegar.sin_comentarios((RAIZ / carpeta / "wrangler.produccion.jsonc").read_text(encoding="utf-8"))
    configuracion = json.loads(texto)
    assert "routes" not in configuracion
    assert configuracion["workers_dev"] is False
    if carpeta == "nube-mcp":
        assert configuracion["vars"] == {"URL_APP": "", "URL_MCP": ""}
