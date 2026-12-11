-- FAQ de exemplo (uma clínica fictícia). Só insere se a tabela estiver vazia.
INSERT INTO faq (question, answer)
SELECT * FROM (VALUES
  ('Qual o horário de funcionamento da clínica?', 'A clínica abre de segunda a sexta, das 8h às 18h, e aos sábados das 8h às 12h.'),
  ('Onde fica a clínica?', 'Ficamos na Rua das Flores, 123, Centro, Belo Horizonte.'),
  ('Vocês aceitam plano de saúde?', 'Aceitamos Unimed, Bradesco Saúde e SulAmérica. Outros planos, só particular.'),
  ('Como remarcar uma consulta?', 'Para remarcar, responda com a palavra REMARCAR e a nova data desejada, com 24 horas de antecedência.'),
  ('A farmácia entrega remédios em casa?', 'Sim, a farmácia entrega em até 2 horas na região central. A taxa é de R$ 8.')
) AS v(question, answer)
WHERE NOT EXISTS (SELECT 1 FROM faq);
