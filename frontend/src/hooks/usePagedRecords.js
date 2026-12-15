import { useState } from "react";
import { useDebouncedValue } from "./useDebouncedValue";
import { useResource } from "./useResource";

export function usePagedRecords(path, filters = {}, refreshOptions) {
  const search = useDebouncedValue(filters.search);
  const key = new URLSearchParams(Object.entries({ ...filters, search }).filter(([, value]) => value)).toString();
  const [selection, setSelection] = useState(null);
  const page = selection?.key === key ? selection.page : 1;
  const resource = useResource(`${path}?page=${page}${key ? `&${key}` : ""}`, refreshOptions);
  const setPage = (next) => setSelection({ key, page: next });
  return { ...resource, page, setPage };
}
