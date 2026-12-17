using Dapper;
using Npgsql;

namespace TalentFlow;

public sealed class DomainError(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}

/// <summary>
/// SQL access shared by every feature. Reads use a short-lived connection; writes that
/// must lock, validate and record history together run inside <see cref="Transaction{T}"/>.
/// Rows are mapped to explicit records, so every column sent to a client is listed in SQL.
/// </summary>
public sealed partial class Store(NpgsqlDataSource source, IDocumentStorage storage)
{
    static Store() => DefaultTypeMap.MatchNamesWithUnderscores = true;

    /// <summary>Keeps CV contents in PostgreSQL (tests and tools).</summary>
    public Store(NpgsqlDataSource source) : this(source, new DatabaseStorage()) { }

    public async Task<List<T>> List<T>(string sql, object? args = null)
    {
        await using var connection = await source.OpenConnectionAsync();
        return (await connection.QueryAsync<T>(sql, args)).AsList();
    }

    public async Task<T?> Find<T>(string sql, object? args = null)
    {
        await using var connection = await source.OpenConnectionAsync();
        return await connection.QueryFirstOrDefaultAsync<T>(sql, args);
    }

    public async Task<T> One<T>(string sql, object? args = null)
    {
        await using var connection = await source.OpenConnectionAsync();
        return await connection.QuerySingleAsync<T>(sql, args);
    }

    public async Task<int> Execute(string sql, object? args = null)
    {
        await using var connection = await source.OpenConnectionAsync();
        return await connection.ExecuteAsync(sql, args);
    }

    public async Task<bool> Exists(string sql, object? args = null)
    {
        await using var connection = await source.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<bool>($"select exists({sql})", args);
    }

    /// <summary>Runs <paramref name="work"/> in one transaction, committed only if it returns.</summary>
    public async Task<T> Transaction<T>(Func<Tx, Task<T>> work)
    {
        await using var connection = await source.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();
        var result = await work(new Tx(connection, transaction));
        await transaction.CommitAsync();
        return result;
    }

    public Task Transaction(Func<Tx, Task> work) => Transaction(async tx =>
    {
        await work(tx);
        return true;
    });

    public async Task RequireOwned(string table, Guid id, Guid company)
    {
        if (table is not ("applications" or "jobs")) throw new ArgumentException("Invalid table", nameof(table));
        if (!await Exists($"select 1 from {table} where id=@id and company_id=@company", new { id, company }))
            throw new DomainError(404, "Dossier introuvable.");
    }

    /// <summary>Explains why an optimistic update matched no row: unknown record or stale version.</summary>
    public async Task MissingOrConflict(string table, Guid id, Guid company)
    {
        await RequireOwned(table, id, company);
        throw new DomainError(409, "Ce dossier a changé. Rechargez-le avant de réessayer.");
    }
}

/// <summary>Queries bound to one open transaction.</summary>
public sealed class Tx(NpgsqlConnection connection, NpgsqlTransaction transaction)
{
    public async Task<List<T>> List<T>(string sql, object? args = null) =>
        (await connection.QueryAsync<T>(sql, args, transaction)).AsList();

    public Task<T?> Find<T>(string sql, object? args = null) =>
        connection.QueryFirstOrDefaultAsync<T>(sql, args, transaction);

    public Task<T> One<T>(string sql, object? args = null) =>
        connection.QuerySingleAsync<T>(sql, args, transaction);

    public Task<int> Execute(string sql, object? args = null) =>
        connection.ExecuteAsync(sql, args, transaction);

    public Task<bool> Exists(string sql, object? args = null) =>
        connection.ExecuteScalarAsync<bool>($"select exists({sql})", args, transaction);
}
