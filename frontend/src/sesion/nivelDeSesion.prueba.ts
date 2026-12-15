import type { Session } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { nivelDeSesion } from "./nivelDeSesion";

function base64url(texto: string): string {
  return btoa(texto).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function tokenCon(carga: object): string {
  return `${base64url(JSON.stringify({ alg: "HS256" }))}.${base64url(JSON.stringify(carga))}.firma`;
}

function sesionCon(accessToken: string, factores?: { status: string }[]): Session {
  return {
    access_token: accessToken,
    user: { id: "usuario-ana", email: "ana@ejemplo.test", factors: factores },
  } as unknown as Session;
}

describe("nivelDeSesion", () => {
  it("test_token_aal2_da_nivel_actual_aal2", () => {
    const sesion = sesionCon(tokenCon({ sub: "usuario-ana", aal: "aal2" }), [
      { status: "verified" },
    ]);

    expect(nivelDeSesion(sesion)).toEqual({ actual: "aal2", siguiente: "aal2" });
  });

  it("test_aal1_con_factor_verificado_pide_aal2", () => {
    const sesion = sesionCon(tokenCon({ aal: "aal1" }), [
      { status: "unverified" },
      { status: "verified" },
    ]);

    expect(nivelDeSesion(sesion)).toEqual({ actual: "aal1", siguiente: "aal2" });
  });

  it("test_aal1_solo_con_factores_sin_verificar_sigue_en_aal1", () => {
    const sesion = sesionCon(tokenCon({ aal: "aal1" }), [{ status: "unverified" }]);

    expect(nivelDeSesion(sesion)).toEqual({ actual: "aal1", siguiente: "aal1" });
  });

  it("test_aal1_sin_factores_sigue_en_aal1", () => {
    expect(nivelDeSesion(sesionCon(tokenCon({ aal: "aal1" })))).toEqual({
      actual: "aal1",
      siguiente: "aal1",
    });
    expect(nivelDeSesion(sesionCon(tokenCon({ aal: "aal1" }), []))).toEqual({
      actual: "aal1",
      siguiente: "aal1",
    });
  });

  it("test_carga_con_caracteres_de_base64url_se_lee", () => {
    // «??>» en base64 estándar lleva «/» y «+»; en base64url, «_» y «-».
    const carga = base64url(JSON.stringify({ aal: "aal2", relleno: "??>??>" }));
    expect(carga).toMatch(/[-_]/);

    expect(nivelDeSesion(sesionCon(`encabezado.${carga}.firma`)).actual).toBe("aal2");
  });

  it("test_token_ilegible_o_sin_aal_cuenta_como_aal1", () => {
    for (const token of ["token-de-ana", "a.%%%.b", "", tokenCon({ sub: "usuario-ana" })]) {
      expect(nivelDeSesion(sesionCon(token)).actual).toBe("aal1");
    }
    expect(nivelDeSesion(sesionCon(tokenCon({ aal: "aal3" }))).actual).toBe("aal1");
  });
});
