// Um helper mínimo no estilo do pg-script (do CTO do Cogfy):
// escrever SQL como template string, com os valores virando parâmetros ($1, $2...).
//
//   sql`SELECT * FROM messages WHERE conversation_id = ${id}`
//   → { text: 'SELECT * FROM messages WHERE conversation_id = $1', values: [id] }
//
// Isso evita SQL injection sem precisar de ORM: o driver `pg` manda os valores separados.

export interface SqlQuery {
  text: string;
  values: unknown[];
}

export function sql(strings: TemplateStringsArray, ...values: unknown[]): SqlQuery {
  let text = strings[0];
  for (let i = 0; i < values.length; i++) {
    text += `$${i + 1}${strings[i + 1]}`;
  }
  return { text, values };
}
