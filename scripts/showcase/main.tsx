import { createRoot } from "react-dom/client";
import { Desk } from "../../src/components/operations/desk";
import { businessDay } from "../../src/modules/operations/values";

createRoot(document.getElementById("pilot")!).render(<Desk name="示例用户" day={businessDay()}/>);
