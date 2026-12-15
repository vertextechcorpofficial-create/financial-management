import { directusItems } from "../../server/directus";
import { positiveId } from "./state";

interface ActorDepartmentRow {
  user_department?: unknown;
}

// Best-effort default: the acting user's department, only when the user row,
// its user_department, and the department row itself all exist.
export async function actorDepartmentId(actorId: number | null, signal?: AbortSignal): Promise<number | null> {
  try {
    const id = positiveId(actorId);
    if (id === null) return null;
    const users = await directusItems<ActorDepartmentRow>("user", {
      "filter[user_id][_eq]": String(id),
      fields: "user_id,user_department",
      limit: "1"
    }, { signal });
    const departmentId = positiveId(users[0]?.user_department);
    if (departmentId === null) return null;
    const departments = await directusItems<{ department_id?: unknown }>("department", {
      "filter[department_id][_eq]": String(departmentId),
      "filter[is_delete][_eq]": "0",
      fields: "department_id",
      limit: "1"
    }, { signal });
    return departments[0] ? departmentId : null;
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    return null;
  }
}
