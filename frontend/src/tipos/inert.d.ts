/**
 * Declara `inert` para React 18.
 *
 * `inert` es un atributo estándar de HTML: saca un subárbol del orden de
 * tabulación, bloquea el puntero y lo oculta de los lectores de pantalla, todo
 * de una vez. Lo usa `Modal.tsx` en la capa que se está desvaneciendo, porque
 * `aria-hidden` por sí solo no quita del tabulador.
 *
 * React 19 ya lo trae en sus tipos y lo trata como booleano. Aquí hay React 18,
 * donde no existe en `@types/react` y además hay que pasarlo como cadena: con
 * `inert={true}` React avisa por consola y no escribe nada.
 *
 * Cuando el proyecto pase a React 19, este archivo se borra y el atributo se
 * escribe como `inert={!abierto}`.
 */

import "react";

declare module "react" {
  interface HTMLAttributes<T> {
    inert?: "" | undefined;
  }
}
