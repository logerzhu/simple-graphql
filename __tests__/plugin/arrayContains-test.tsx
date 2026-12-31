import { DataTypes, Sequelize } from 'sequelize'
import { SGModelCtrl } from '../../src'
import arrayContains from '../../src/plugin/arrayContains'

// Exercise actual dialect quoting and bind generation without opening a connection.
test.each([
  ['mysql', 'JSON_CONTAINS', '`Item`.`labels`'],
  ['mariadb', 'JSON_CONTAINS', '`Item`.`labels`'],
  ['postgres', 'AS jsonb', '"Item"."labels"'],
  ['mssql', 'OPENJSON', '[Item].[labels]']
] as const)(
  '%s 的 contains 使用映射列名和独立的绑定参数',
  async (dialect, operator, column) => {
    const db = new Sequelize({ dialect, dialectModule: {}, logging: false })
    try {
      const model = db.define('Item', {
        tags: { type: DataTypes.JSON, field: 'labels' }
      })
      const bind: unknown[] = ['first']
      const predicate = arrayContains(
        model as unknown as SGModelCtrl,
        'tags',
        "O'Reilly",
        bind
      )
      const sql = (predicate as unknown as { val: string }).val
      expect(sql).toContain(operator)
      expect(sql).toContain(column)
      expect(sql).toContain('$2')
      expect(sql).not.toContain("O'Reilly")
      expect(JSON.parse(bind[1] as string)).toEqual(
        dialect === 'mysql' || dialect === 'mariadb' ? "O'Reilly" : ["O'Reilly"]
      )
    } finally {
      await db.close()
    }
  }
)
