import { prepareJuliaGuardianContext } from "../src/pilot/julia-guardian-build"

const [commit, imageId, workspace, reference, attempt] = process.argv.slice(2)
if (process.argv.length !== 7) throw new Error("Supply the completed canonical Node build commit, exact image ID, owned workspace, reference and successful attempt.")
console.log(JSON.stringify(prepareJuliaGuardianContext(process.cwd(), commit, imageId, workspace, { reference, attempt: Number(attempt) })))
