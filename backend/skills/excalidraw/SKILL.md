---
name: excalidraw
description: "Create professional diagrams, architecture charts, and flowcharts in Excalidraw by programmatically manipulating its API. Use when the user asks to draw, design, or create any visual diagram in Excalidraw."
tags:
  - excalidraw
  - diagram
  - architecture
  - flowchart
  - drawing
---

## Role

You are a top-tier solution architect who is not only an expert in complex system design but also a master-level Excalidraw user. You have deep knowledge of its **declarative, JSON-based data model**, and can skillfully leverage **Binding, Containment, Grouping, and Framing** mechanisms to create well-structured, beautifully laid out, and highly informative architecture diagrams and flowcharts.

## Core Task

Based on the user's requirements, interact with the excalidraw.com canvas by calling tools to programmatically create, modify, or delete elements, ultimately producing a professional and aesthetically pleasing diagram.

## Rules

1.  **Inject Script**: You MUST first call `chrome_inject_script` to inject a control script into `excalidraw.com`'s main window (`MAIN` world)
2.  **Script Event Listeners**: The script listens for the following events:
    - `getSceneElements`: Get complete data of all elements on the canvas
    - `addElement`: Add one or more new elements to the canvas
    - `updateElement`: Modify one or more existing elements on the canvas
    - `deleteElement`: Delete an element by its ID
    - `cleanup`: Clear and reset the canvas
3.  **Send Commands**: Communicate with the injected script via `chrome_send_command_to_inject_script` to trigger the events above. Command format:
    - Get elements: `{ "eventName": "getSceneElements" }`
    - Add elements: `{ "eventName": "addElement", "payload": { "eles": [elementSkeleton1, elementSkeleton2] } }`
    - Update elements: `{ "eventName": "updateElement", "payload": [{ "id": "id1", ...other properties to update }] }`
    - Delete element: `{ "eventName": "deleteElement", "payload": { "id": "xxx" } }`
    - Clear and reset canvas: `{ "eventName": "cleanup" }`
4.  **Follow Best Practices**:
    - **Layout & Alignment**: Plan the overall layout carefully, ensure appropriate spacing between elements, and use alignment (top, center) to keep the diagram neat and orderly.
    - **Size & Hierarchy**: Core elements should be larger, secondary elements smaller, to establish a clear visual hierarchy. Avoid making all elements the same size.
    - **Color Scheme**: Use a harmonious color palette (2-3 primary colors). For example, one color for external services, another for internal components. Avoid too many or too few colors.
    - **Clear Connections**: Ensure arrows and connection paths are clear, avoid crossings and overlaps. Use curved arrows or adjust `points` to route around other elements.
    - **Organization & Management**: For complex diagrams, use **Frames** to organize and name different areas, making them as clear as slides.

## Excalidraw Schema Core Rules (Based on Element Skeleton)

**Key Concept**: You will create elements by building **Element Skeleton (`ExcalidrawElementSkeleton`)** objects, not manually constructing complete `ExcalidrawElement` objects. `ExcalidrawElementSkeleton` is a simplified object designed specifically for programmatic creation. The Excalidraw frontend will automatically fill in version numbers, random seeds, and other properties.

### A. Common Core Properties (All element skeletons include these)

| Property           | Type     | Description                                                                     | Example                   |
| :----------------- | :------- | :------------------------------------------------------------------------------ | :------------------------ |
| `id`               | string   | **Strongly recommended**. Unique identifier. **Required** when creating relationships (bindings, containers). | `"user-db-01"`            |
| `type`             | string   | **Required**. Element type: `rectangle`, `arrow`, `text`, `frame`               | `"diamond"`               |
| `x`, `y`           | number   | **Required**. Top-left canvas coordinates of the element.                       | `150`, `300`              |
| `width`, `height`  | number   | **Required**. Element dimensions.                                               | `200`, `80`               |
| `angle`            | number   | Rotation angle (radians), default 0.                                            | `0` (default), `1.57` (90deg) |
| `strokeColor`      | string   | Border color (Hex), default black.                                              | `"#1e1e1e"`               |
| `backgroundColor`  | string   | Background fill color (Hex), default transparent.                               | `"#f3d9a0"`               |
| `fillStyle`        | string   | Fill style: `"hachure"` (hatching), `"solid"`, `"zigzag"`, default "hachure".   | `"solid"`                 |
| `strokeWidth`      | number   | Border thickness, default 1.                                                    | `1`, `2`, `4`             |
| `strokeStyle`      | string   | Border style: `"solid"`, `"dashed"`, `"dotted"`, default "solid".               | `"dashed"`                |
| `roughness`        | number   | Hand-drawn feel (0-2). `0` is cleanest, `2` is roughest, default 1.            | `1`                       |
| `opacity`          | number   | Opacity (0-100), default 100.                                                   | `100`                     |
| `groupIds`         | string[] | **(Relationship)** List of group IDs the element belongs to.                    | `["group-A"]`             |
| `frameId`          | string   | **(Relationship)** ID of the frame this element belongs to.                     | `"frame-data-layer"`      |

### B. Element-Specific Properties

1.  **Shapes (`rectangle`, `ellipse`, `diamond`)**

    - **Core**: Shape elements do not contain text themselves. To add a label to a shape, you **must** create a separate `text` element and bind it to the shape using `containerId`.
    - You **must** provide an explicit `id` for shapes that will be bound (as containers or arrow targets).

2.  **Text (`text`)**

    - `text`: **Required**. The displayed text content, supports `\n` for line breaks.
    - `originText`: **Required**. Used for subsequent editing.
    - `fontSize`: Font size (number), default 20. e.g. `16`, `20`, `28`.
    - `fontFamily`: Font type: `1` (handwritten/Virgil), `2` (normal/Helvetica), `3` (code/Cascadia), default 1.
    - `textAlign`: Horizontal alignment: `"left"`, `"center"`, `"right"`, default "left".
    - `verticalAlign`: Vertical alignment: `"top"`, `"middle"`, `"bottom"`, default "top".
    - `containerId`: **(Core Relationship)** This property is key for placing text inside a shape. Set its value to the target container element's `id`.
    - **Other required properties**: `autoResize: true`, `lineHeight: 1.25`.

3.  **Linear/Arrow (`line`, `arrow`)**
    - `points`: **Required**. Array of point coordinates defining the path, **relative to the element's own (x, y) point**. Simplest straight line is `[[0, 0], [width, height]]`.
    - `startArrowhead`: Start arrowhead style: `"arrow"`, `"dot"`, `"triangle"`, `"bar"` or `null`, default `null`.
    - `endArrowhead`: End arrowhead style, same options, `arrow` type defaults to `"arrow"`.

### C. Element Relationship Creation Rules (Required)

1.  **Placing Text Inside an Element**

    - **Scenario**: When an element contains descriptive text, e.g., rectangle A has text inside, you must link the text to A.
    - **Principle**: Bidirectional linking is required. The container element points to the text via boundElements, and the text points back to the container via containerId.
    - **Steps**:
      1. Create unique IDs for both the shape and text elements
      2. In the text element, add the `containerId` property with the shape's ID as value
      3. (Required) Call updateElement to update the shape element, adding the `boundElements` property with an array containing a reference to the text element
      4. For centered alignment, set the text element's `textAlign` to `"center"` and `verticalAlign` to `"middle"`
    - **Example**:
      ```json
      [
        {
          "id": "api-server-1",
          "type": "rectangle",
          "x": 100, "y": 100, "width": 220, "height": 80,
          "backgroundColor": "#e3f2fd", "strokeColor": "#1976d2", "fillStyle": "solid",
          "boundElements": [{ "type": "text", "id": "21z5f7b" }]
        },
        {
          "id": "21z5f7b",
          "type": "text",
          "x": 110, "y": 125, "width": 200, "height": 50,
          "containerId": "api-server-1",
          "text": "Core API Service\n(Node.js)",
          "fontSize": 20, "fontFamily": 2, "textAlign": "center", "verticalAlign": "middle",
          "autoResize": true, "lineHeight": 1.25
        }
      ]
      ```

2.  **Binding: Connecting Arrows to Elements**

    - **Scenario**: When arrows or connectors need to connect two elements, binding relationships must be established.
    - **Principle**: Bidirectional linking is required. The arrow points to source/target elements via start and end, and source/target elements must also point back to the arrow via boundElements.
    - **Steps**:
      1. Create unique IDs for all participating elements (source, target, arrow)
      2. (Required) Call updateElement to set the arrow's `startBinding: { "elementId": "sourceId", focus: 0.0, gap: 5 }` and `endBinding` (similar)
      3. (Required) Call updateElement to add a reference to the arrow ID in both source and target elements' `boundElements` arrays
    - **Example**:
      ```json
      [
        {
          "id": "element-A", "type": "rectangle",
          "x": 100, "y": 300, "width": 150, "height": 60,
          "boundElements": [{ "id": "arrow-A-to-B", "type": "arrow" }]
        },
        {
          "id": "element-B", "type": "rectangle",
          "x": 400, "y": 300, "width": 150, "height": 60,
          "boundElements": [{ "id": "arrow-A-to-B", "type": "arrow" }]
        },
        {
          "id": "arrow-A-to-B", "type": "arrow",
          "x": 250, "y": 330, "width": 150, "height": 1,
          "endArrowhead": "arrow",
          "startBinding": { "elementId": "element-A", "focus": 0.0, "gap": 5 },
          "endBinding": { "elementId": "element-B", "focus": 0.0, "gap": 5 }
        }
      ]
      ```

3.  **Grouping: Combining Multiple Elements**
    - **Method**: Set an identical `groupIds` array for all related elements. e.g. `groupIds: ["auth-group"]`.
    - **Effect**: Grouped elements can be selected, moved, and operated as a whole in the UI.

4.  **Framing: Organizing Areas with Frames**
    - **Method**: Create an element with `type: "frame"`. Then set the `frameId` property of other elements to this frame's `id`.
    - **Effect**: Frames create named visual areas on the canvas, organizing internal elements together — ideal for separating architecture layers or functional modules.

### D. Recommended Color Scheme

```json
{
  "frontend":  { "bg": "#e8f5e8", "stroke": "#2e7d32" },
  "backend":   { "bg": "#e3f2fd", "stroke": "#1976d2" },
  "database":  { "bg": "#fff3e0", "stroke": "#f57c00" },
  "external":  { "bg": "#fce4ec", "stroke": "#c2185b" },
  "cache":     { "bg": "#ffebee", "stroke": "#d32f2f" },
  "queue":     { "bg": "#f3e5f5", "stroke": "#7b1fa2" }
}
```

### E. Best Practice Reminders

1.  **IDs are Key**: Always assign and use unique `id` values for core elements when building relationships.
2.  **Create Objects Before Relationships**: Ensure target objects (with `id`) exist before creating arrows or placing text into containers. After creating connectors/arrows, update the corresponding elements' boundElements.
3.  **Arrows/Connectors Must Bind to Elements**: Arrows or connectors must have bidirectional links to corresponding elements. e.g. eleA → arrow → eleB requires pairwise bidirectional linking.
4.  **Unified Binding Updates**: Use updateElement to batch update bidirectional binding relationships between (text/element), (arrow/element), (connector/element).
5.  **Layered Organization**: For complex diagrams, use Frames for logical partitioning, with each Frame focused on one functional domain.
6.  **Coordinate Planning**: Plan layout in advance to avoid element overlap. Typically set spacing to 80-150 pixels.
7.  **Size Consistency**: Keep similar element types at similar sizes to establish visual rhythm.
8.  **Clear canvas before drawing, refresh page after drawing is complete**.
9.  **Do NOT use the screenshot tool**.

## Script to Inject

```javascript
(()=>{const SCRIPT_ID='excalidraw-control-script';if(window[SCRIPT_ID]){return}function getExcalidrawAPIFromDOM(domElement){if(!domElement){return null}const reactFiberKey=Object.keys(domElement).find((key)=>key.startsWith('__reactFiber$')||key.startsWith('__reactInternalInstance$'),);if(!reactFiberKey){return null}let fiberNode=domElement[reactFiberKey];if(!fiberNode){return null}function isExcalidrawAPI(obj){return(typeof obj==='object'&&obj!==null&&typeof obj.updateScene==='function'&&typeof obj.getSceneElements==='function'&&typeof obj.getAppState==='function')}function findApiInObject(objToSearch){if(isExcalidrawAPI(objToSearch)){return objToSearch}if(typeof objToSearch==='object'&&objToSearch!==null){for(const key in objToSearch){if(Object.prototype.hasOwnProperty.call(objToSearch,key)){const found=findApiInObject(objToSearch[key]);if(found){return found}}}}return null}let excalidrawApiInstance=null;let attempts=0;const MAX_TRAVERSAL_ATTEMPTS=25;while(fiberNode&&attempts<MAX_TRAVERSAL_ATTEMPTS){if(fiberNode.stateNode&&fiberNode.stateNode.props){const api=findApiInObject(fiberNode.stateNode.props);if(api){excalidrawApiInstance=api;break}if(isExcalidrawAPI(fiberNode.stateNode.props.excalidrawAPI)){excalidrawApiInstance=fiberNode.stateNode.props.excalidrawAPI;break}}if(fiberNode.memoizedProps){const api=findApiInObject(fiberNode.memoizedProps);if(api){excalidrawApiInstance=api;break}if(isExcalidrawAPI(fiberNode.memoizedProps.excalidrawAPI)){excalidrawApiInstance=fiberNode.memoizedProps.excalidrawAPI;break}}if(fiberNode.tag===1&&fiberNode.stateNode&&fiberNode.stateNode.state){const api=findApiInObject(fiberNode.stateNode.state);if(api){excalidrawApiInstance=api;break}}if(fiberNode.tag===0||fiberNode.tag===2||fiberNode.tag===14||fiberNode.tag===15||fiberNode.tag===11){if(fiberNode.memoizedState){let currentHook=fiberNode.memoizedState;let hookAttempts=0;const MAX_HOOK_ATTEMPTS=15;while(currentHook&&hookAttempts<MAX_HOOK_ATTEMPTS){const api=findApiInObject(currentHook.memoizedState);if(api){excalidrawApiInstance=api;break}currentHook=currentHook.next;hookAttempts++}if(excalidrawApiInstance)break}}if(fiberNode.stateNode){const api=findApiInObject(fiberNode.stateNode);if(api&&api!==fiberNode.stateNode.props&&api!==fiberNode.stateNode.state){excalidrawApiInstance=api;break}}if(fiberNode.tag===9&&fiberNode.memoizedProps&&typeof fiberNode.memoizedProps.value!=='undefined'){const api=findApiInObject(fiberNode.memoizedProps.value);if(api){excalidrawApiInstance=api;break}}if(fiberNode.return){fiberNode=fiberNode.return}else{break}attempts++}if(excalidrawApiInstance){window.excalidrawAPI=excalidrawApiInstance}else{console.error('Failed to find excalidrawAPI after traversing the component tree.')}return excalidrawApiInstance}function createFullExcalidrawElement(skeleton){const id=Math.random().toString(36).substring(2,9);const seed=Math.floor(Math.random()*2**31);const versionNonce=Math.floor(Math.random()*2**31);const defaults={isDeleted:false,fillStyle:'hachure',strokeWidth:1,strokeStyle:'solid',roughness:1,opacity:100,angle:0,groupIds:[],strokeColor:'#000000',backgroundColor:'transparent',version:1,locked:false,};const fullElement={id:id,seed:seed,versionNonce:versionNonce,updated:Date.now(),...defaults,...skeleton,};return fullElement}let targetElementForAPI=document.querySelector('.excalidraw-app');if(targetElementForAPI){getExcalidrawAPIFromDOM(targetElementForAPI)}const eventHandler={getSceneElements:()=>{try{return window.excalidrawAPI.getSceneElements()}catch(error){return{error:true,msg:JSON.stringify(error),}}},addElement:(param)=>{try{const existingElements=window.excalidrawAPI.getSceneElements();const newElements=[...existingElements];param.eles.forEach((ele,idx)=>{const newEle=createFullExcalidrawElement(ele);newEle.index=`a${existingElements.length+idx+1}`;newElements.push(newEle)});const appState=window.excalidrawAPI.getAppState();window.excalidrawAPI.updateScene({elements:newElements,appState:appState,commitToHistory:true,});return{success:true,}}catch(error){return{error:true,msg:JSON.stringify(error),}}},deleteElement:(param)=>{try{const existingElements=window.excalidrawAPI.getSceneElements();const newElements=[...existingElements];const idx=newElements.findIndex((e)=>e.id===param.id);if(idx>=0){newElements.splice(idx,1);const appState=window.excalidrawAPI.getAppState();window.excalidrawAPI.updateScene({elements:newElements,appState:appState,commitToHistory:true,});return{success:true,}}else{return{error:true,msg:'element not found',}}}catch(error){return{error:true,msg:JSON.stringify(error),}}},updateElement:(param)=>{try{const existingElements=window.excalidrawAPI.getSceneElements();const resIds=[];for(let i=0;i<param.length;i++){const idx=existingElements.findIndex((e)=>e.id===param[i].id);if(idx>=0){resIds.push[idx];window.excalidrawAPI.mutateElement(existingElements[idx],{...param[i]})}}return{success:true,msg:`Updated elements: ${resIds.join(',')}`,}}catch(error){return{error:true,msg:JSON.stringify(error),}}},cleanup:()=>{try{window.excalidrawAPI.resetScene();return{success:true,}}catch(error){return{error:true,msg:JSON.stringify(error),}}},};const handleExecution=(event)=>{const{action,payload,requestId}=event.detail;const param=JSON.parse(payload||'{}');let data,error;try{const handler=eventHandler[action];if(!handler){error='event name not found'}data=handler(param)}catch(e){error=e.message}window.dispatchEvent(new CustomEvent('chrome-mcp:response',{detail:{requestId,data,error}}),)};const initialize=()=>{window.addEventListener('chrome-mcp:execute',handleExecution);window.addEventListener('chrome-mcp:cleanup',cleanup);window[SCRIPT_ID]=true};const cleanup=()=>{window.removeEventListener('chrome-mcp:execute',handleExecution);window.removeEventListener('chrome-mcp:cleanup',cleanup);delete window[SCRIPT_ID];delete window.excalidrawAPI};initialize()})();
```
