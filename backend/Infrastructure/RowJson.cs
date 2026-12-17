using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;

namespace TalentFlow;

/// <summary>
/// Marks a database row record. Rows keep the snake_case column names of the API contract
/// (<c>job_title</c>, <c>created_at</c>), while request records stay camelCase.
/// </summary>
public interface IRow;

public static class RowJson
{
    public static void SnakeCaseRows(JsonTypeInfo info)
    {
        if (info.Kind != JsonTypeInfoKind.Object || !typeof(IRow).IsAssignableFrom(info.Type)) return;
        foreach (var property in info.Properties)
        {
            if (property.AttributeProvider is MemberInfo member)
                property.Name = JsonNamingPolicy.SnakeCaseLower.ConvertName(member.Name);
        }
    }
}
