/** @satisfies {import("@tome/agent").ToolRegistration} */
const count = {
	name: "count_words",
	description: "Count whitespace-separated words in the supplied text.",
	parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
	replay: "safe",
	/** @param {{ text: string }} input */
	async execute({ text }) {
		const words = text.match(/\S+/gu)?.length ?? 0;
		return { output: [{ type: "text", text: String(words) }], details: { view: { words } } };
	},
};

const results = `<style>
  section{display:flex;align-items:baseline;gap:0.6ch;padding:8px 0}
  strong{color:var(--accent);font-size:20px;font-variant-numeric:tabular-nums}
  span{margin-right:auto;font-size:14px}
  progress{width:100%;height:10px;accent-color:var(--accent)}
</style>
<script>
  const history=tome.view==="session"
  const largest=tome.calls.reduce((max,call)=>Math.max(max,call.value?.words??0),1)
  for(const [i,{status,value}] of tome.calls.entries()){
    const row=document.createElement("section")
    if(history){
      const label=document.createElement("span")
      label.textContent="Draft "+(i+1)
      row.append(label)
    }
    const number=document.createElement("strong")
    number.textContent=value?.words ?? status
    row.append(number)
    if(value)row.append(value.words===1?"word":"words")
    document.body.append(row)
    if(history&&value){
      const bar=document.createElement("progress")
      bar.max=largest
      bar.value=value.words
      bar.setAttribute("aria-label","Draft "+(i+1)+" relative length")
      document.body.append(bar)
    }
  }
</script>`;

/** @satisfies {import("@tome/server/v1").AgentExtension} */
const counter = {
	name: "word-count",
	documentation:
		"# Word counter\n\nUse count_words on a draft to count words separated by whitespace. Compare drafts in the Word counts pane.",
	tools: [count],
	toolView: { id: "words", name: "Word counts", tool: count.name, card: results, pane: results },
	ui: {
		id: "words",
		name: "Word counter",
		views: ["panel"],
		html: `<style>
        main{max-width:38rem;margin:5vh auto}
        textarea{display:block;width:100%;padding:1rem;border-radius:12px;margin:1rem 0;background:transparent;color:inherit}
        output{font-size:24px;font-weight:600;color:var(--accent)}
      </style>
      <main><label>Paste a draft to count words on this device.<textarea rows="9"></textarea></label>
      <output>0 words</output></main>
      <script>
        document.querySelector("textarea").oninput=event=>{
          const total=event.target.value.match(/\\S+/gu)?.length??0
          document.querySelector("output").textContent=total+(total===1?" word":" words")
        }
      </script>`,
	},
};

export default counter;
