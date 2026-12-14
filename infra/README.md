# Infrastructure (Terraform)

**Not used for production.** The live app was set up by hand; see [../docs/11-OPERATIONS.md](../docs/11-OPERATIONS.md). Do not run `terraform apply` against the live project without comparing these files with what is really there.

- `modules/`: Cloud Run, Cloud SQL, storage, scheduler, secrets, networking
- `environments/{dev,staging,prod}/`: the same modules with different sizes

For a new environment: run `environments/<env>/bootstrap-terraform-sa.sh`, copy `terraform.tfvars.example` to `terraform.tfvars`, then `terraform init`, `plan`, `apply`. Never put secret values in `terraform.tfvars`.
